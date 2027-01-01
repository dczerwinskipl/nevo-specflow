/**
 * Update (#264): the owner's confirmed preview reserves the update and runs the merge.
 */
import { randomBytes } from 'node:crypto';

import type { SpecFlowEngine } from '../../application';
import { ownExecutorIdentity } from '../durable';
import { readWorkspaceRegistry } from '../../project/workspace/registry/registry';
import { openVersionControl } from '../../version-control';
import { flushDocumentCommits } from '../documents/queue';
import { assertSharedResourcesAvailable } from '../coordination/resources';
import { SharedResourceError } from '../durable/claims';
import { integrationName, integrationTip } from '../integration-branch';
import {
  gitOperationState,
  isAncestor,
  resolveCommit,
  statusEntries,
  treeOf,
  attachedBranch,
  holdBridge,
} from './git';
import {
  findBranchUpdateJournal,
  publishReservedBranchUpdate,
  withBranchUpdateLock,
} from './journal-store';
import { sideOfUpdate, type MergedFacts, type MergedUpdate } from './merged-changes';
import { bridgeMessage } from './message';
import {
  BRANCH_UPDATE_JOURNAL_VERSION,
  branchUpdateError,
  resourcesForBranchUpdate,
  type BranchUpdateBase,
  type BranchUpdateFrom,
  type BranchUpdateJournal,
  type BranchUpdatePlan,
  type TakenBackChoice,
} from './model';
import { backfillCreatedFor } from './created-for';
import {
  mergedOf,
  previewForTarget,
  upstreamOf,
  type BranchUpdatePreview,
  type MergedBranch,
} from './preview';
import { nowIso, runMergeStep, type BranchUpdateHooks } from './steps';
import { resolveBranchUpdateTarget, type BranchTarget, type BranchUpdateTarget } from './target';
import { type BranchUpdateOperationView, inProcess, viewOf } from './operation-view';
import { type BranchUpdateReadOptions } from './status';

export interface BranchUpdateRequest {
  readonly specId: string;
  /** UUID chosen by the caller: the same id replays the same operation. */
  readonly operationId: string;
  /** Absent: the integration branch. */
  readonly from?: BranchUpdateFrom;
  readonly base: BranchUpdateBase;
  /** The `fingerprint` of the preview the owner saw. */
  readonly previewFingerprint: string;
  /** The owner confirmed the consequences the preview named as needing confirmation. */
  readonly confirmConsequences?: boolean;
  /**
   * `start-point` only: the owner's explicit assumption that the integration branch already
   * contains the start commit's work, naming that commit (ADR 0038 D11).
   */
  readonly confirmStartPointIntegrated?: string;
  /**
   * The merged change requests of the branch, as the host process read them (ADR 0048). They are part
   * of what the preview shows, so other ones than at the preview refuse the update as stale.
   */
  readonly merged?: MergedFacts;
  /** The owner's decision about work the preview says was taken back. */
  readonly takenBack?: TakenBackChoice;
}

export type BranchUpdateResult =
  | { readonly kind: 'up-to-date' }
  | { readonly kind: 'operation'; readonly operation: BranchUpdateOperationView };

/**
 * Updates the branch of `specId`'s checkout from its integration branch, or from its own counterpart
 * on the remote (`from: 'upstream'`, ADR 0044): rechecks the preview the owner saw, reserves the journal, merges, and commits a clean merge in the same request. A merge
 * with conflicts stops in `conflicts` and waits for the owner (Continue or Abort).
 */
export async function updateBranch(
  engine: SpecFlowEngine,
  request: BranchUpdateRequest,
  hooks: BranchUpdateHooks = {},
  options: BranchUpdateReadOptions = {},
): Promise<BranchUpdateResult> {
  const from = request.from ?? 'integration';
  const replay = await findBranchUpdateJournal(engine.context, request.operationId);
  if (replay !== undefined) {
    const { specId, base, integration, merged } = replay.plan;
    if (
      specId !== request.specId ||
      base !== request.base ||
      merged?.takenBack !== request.takenBack ||
      (integration.source === 'upstream') !== (from === 'upstream')
    ) {
      throw branchUpdateError(
        'BRANCH_UPDATE_INVALID',
        'This operationId belongs to another branch update.',
      );
    }

    return { kind: 'operation', operation: await viewOf(engine, replay) };
  }

  const resolved = await resolveBranchUpdateTarget(engine, request.specId);
  // Before the Create journal that proves it expires (the preview only derives it). The write
  // moves the registry revision the plan pins: the target is read again after it, or the
  // reservation would refuse the update's own write as a changed checkout.
  const target = (await backfillCreatedFor(engine, resolved.workspace))
    ? await resolveBranchUpdateTarget(engine, request.specId)
    : resolved;
  const facts = request.merged ?? [];
  const seen = await previewForTarget(engine, target, from, facts);
  assertUpdatable(seen);
  if (seen.relation?.upToDate === true) {
    return { kind: 'up-to-date' };
  }

  if (request.previewFingerprint !== seen.fingerprint) {
    throw staleRefusal(seen);
  }

  const preview = await afterDocumentCommits(engine, target, from, seen, options, facts);
  if (preview.relation?.upToDate === true) {
    return { kind: 'up-to-date' };
  }

  const head = preview.head!;
  const integration = preview.integration!;
  const integrationCommit = integration.commit!;
  let bridge: BranchUpdatePlan['bridge'];
  let consequences = preview.consequences;
  const { chosen, changes, ...learned } = await readChosenUpdate(
    target,
    { ...preview, head, integration: { ...integration, commit: integrationCommit } },
    request,
  );
  if (chosen === 'remove') {
    consequences = preview.merged!.takenBack!.remove.consequences;
  }

  const update =
    learned.update ??
    (from === 'upstream' ? await upstreamOf(target, head, integrationCommit) : undefined)?.update;
  if (update !== undefined) {
    bridge = await bridgeOf(engine, target.root, request.operationId, integration, update);
  }

  if (request.base === 'start-point') {
    const startPoint = preview.startPoint;
    if (startPoint?.status !== 'available') {
      throw branchUpdateError(
        'BRANCH_UPDATE_BLOCKED',
        'Update from start point does not apply to this branch.',
        { startPoint },
      );
    }

    if (request.confirmStartPointIntegrated !== startPoint.startCommit) {
      throw branchUpdateError(
        'BRANCH_UPDATE_CONFIRMATION_REQUIRED',
        `Confirm that ${integrationName(integration)} already contains the work of ${startPoint.startCommit.slice(0, 12)}: ` +
          `the update takes ${integrationName(integration)}'s version of ${String(startPoint.skipped.length)} files of it.`,
        { startPoint },
      );
    }

    if (startPoint.specRecordsChanged.length > 0) {
      throw branchUpdateError(
        'BRANCH_UPDATE_BLOCKED',
        `${integrationName(integration)} changed this checkout's own Specification records.`,
        { paths: startPoint.specRecordsChanged },
      );
    }

    consequences = startPoint.consequences;
    const message = bridgeMessage(
      { integration: { ...integration, commit: integrationCommit } },
      startPoint.startCommit,
    );
    bridge = {
      startCommit: startPoint.startCommit,
      commit: await openVersionControl(engine).commits.writeCommitObject({
        root: target.root,
        operationId: request.operationId,
        kind: 'branch-update-bridge',
        subject: message.subject,
        tree: await treeOf(target.root, integrationCommit),
        parents: [integrationCommit, startPoint.startCommit],
        trailers: message.trailers,
      }),
    };
  }

  if (
    consequences.some((entry) => entry.requiresConfirmation) &&
    request.confirmConsequences !== true
  ) {
    throw branchUpdateError(
      'BRANCH_UPDATE_CONFIRMATION_REQUIRED',
      consequences
        .filter((entry) => entry.requiresConfirmation)
        .map((entry) => entry.summary)
        .join(' '),
      { consequences },
    );
  }

  const plan: BranchUpdatePlan = {
    specId: request.specId,
    occupants: target.occupants.map((entry) => entry.specId),
    workspaceId: target.workspace.workspaceId,
    root: target.root,
    ...(target.workspace.instanceId !== undefined
      ? { instanceId: target.workspace.instanceId }
      : {}),
    primary: target.workspace.kind === 'primary',
    branch: preview.branch!,
    head,
    integration: {
      branch: integration.branch,
      source: integration.source,
      ...(integration.remote !== undefined ? { remote: integration.remote } : {}),
      commit: integrationCommit,
    },
    base: request.base,
    ...(bridge !== undefined ? { bridge } : {}),
    ...(changes !== undefined ? { merged: changes } : {}),
    mergeCommit: bridge?.commit ?? integrationCommit,
    configRevision: target.configRevision,
    registryRevision: target.registry.revision,
    reviewKey: randomBytes(32).toString('hex'),
  };

  return inProcess(request.operationId, async () => {
    const reserved = await reserve(engine, request.operationId, plan);
    // After the reservation, so no ref outlives a refused one; a crash before it is repaired by
    // Recover and the Runtime start (`holdOpenBridges`).
    if (bridge !== undefined) {
      await holdBridge(plan.root, request.operationId, bridge.commit);
    }

    await hooks.afterReserved?.();
    const journal = await runMergeStep(engine, reserved, hooks);

    return { kind: 'operation' as const, operation: await viewOf(engine, journal) };
  });
}

type ChosenBranch = Pick<BranchUpdatePreview, 'merged' | 'mergedUnknown'> & {
  readonly head: string;
  readonly integration: MergedBranch & { readonly commit: string };
};

/**
 * What the update from the integration branch merges in place of its tip (`update`; absent: the tip) and
 * the merged change requests it takes into account, for the answer of the owner about work taken back.
 */
export async function readChosenUpdate(
  target: BranchTarget,
  preview: ChosenBranch,
  request: Pick<BranchUpdateRequest, 'base' | 'takenBack' | 'merged'>,
): Promise<{
  readonly chosen?: TakenBackChoice | 'intact';
  readonly update?: MergedUpdate;
  readonly changes?: NonNullable<BranchUpdatePlan['merged']>;
}> {
  const { takenBack } = request;
  const chosen = chosenUpdate(preview, request);
  // Also where the branch only may have merged work: its records then stay as they are.
  const merged =
    chosen !== undefined || (preview.mergedUnknown === true && request.base === 'git')
      ? await mergedOf(target, preview.head, preview.integration, request.merged ?? [])
      : undefined;
  if (merged === undefined) {
    return chosen === undefined ? {} : { chosen };
  }

  const changes = merged.changes.map(({ headCommit, mergeCommit }) => ({
    headCommit,
    mergeCommit,
  }));

  return {
    ...(chosen !== undefined ? { chosen } : {}),
    update: chosen === 'keep' ? merged.takenBack!.keep! : merged.update,
    ...(changes.length > 0
      ? { changes: { changes, ...(takenBack !== undefined ? { takenBack } : {}) } }
      : {}),
  };
}

/**
 * Which update the owner chose when merged change requests are taken into account; `undefined`
 * without any. Refuses a decision that is missing, not asked for, or not possible.
 */
function chosenUpdate(
  { merged, integration }: Pick<ChosenBranch, 'merged' | 'integration'>,
  { takenBack: choice }: Pick<BranchUpdateRequest, 'takenBack'>,
): TakenBackChoice | 'intact' | undefined {
  const takenBack = merged?.takenBack;
  if (takenBack === undefined) {
    if (choice !== undefined) {
      throw branchUpdateError('BRANCH_UPDATE_INVALID', 'No merged work was taken back.');
    }

    return merged && 'intact';
  }

  const name = integrationName(integration);
  const work = takenBack.references.join(', ');
  if (choice === undefined) {
    throw branchUpdateError(
      'BRANCH_UPDATE_CONFIRMATION_REQUIRED',
      `${name} no longer has all changes of ${work}. Choose whether the branch keeps them ("keep") or loses them too ("remove").`,
      { reason: 'work-taken-back', paths: takenBack.paths },
    );
  }

  if (choice === 'keep' && !takenBack.canKeep) {
    throw branchUpdateError(
      'BRANCH_UPDATE_BLOCKED',
      `${name} changed the same places after it took back the changes of ${work}. Merge with Git to keep them.`,
      { reason: 'work-not-restorable', paths: takenBack.paths },
    );
  }

  return choice;
}

/** The commit Git merges in place of the integration branch; `undefined` when that is not needed. */
export async function bridgeOf(
  engine: SpecFlowEngine,
  root: string,
  operationId: string,
  integration: NonNullable<BranchUpdatePreview['integration']>,
  update: MergedUpdate,
): Promise<BranchUpdatePlan['bridge']> {
  const commit = integration.commit!;
  const side = await sideOfUpdate(root, commit, update);
  if (side === undefined) {
    return undefined;
  }

  const message = bridgeMessage({ integration: { ...integration, commit } }, update.contained);

  return {
    startCommit: update.base,
    commit: await openVersionControl(engine).commits.writeCommitObject({
      root,
      operationId,
      kind: 'branch-update-bridge',
      subject: message.subject,
      ...side,
      trailers: message.trailers,
    }),
  };
}

function assertUpdatable(preview: BranchUpdatePreview): void {
  if (preview.blockers.length > 0) {
    throw branchUpdateError(
      'BRANCH_UPDATE_BLOCKED',
      preview.blockers.map((entry) => entry.summary).join(' '),
      { blockers: preview.blockers },
    );
  }
}

const STALE_MESSAGE = 'The branch, what it merges or the checkout changed.';

const staleRefusal = (preview: BranchUpdatePreview) =>
  branchUpdateError('BRANCH_UPDATE_STALE', STALE_MESSAGE, { preview });

/**
 * The preview the update runs on (S7): the one the owner saw, or, when it named queued document
 * changes and the caller asked, the preview after the queue's flush committed them. Those commits
 * are the only change it accepts: the integration tip is the same and HEAD only moved forward from
 * the HEAD the owner saw; the checkout is checked again (blockers, uncommitted files).
 */
async function afterDocumentCommits(
  engine: SpecFlowEngine,
  target: BranchUpdateTarget,
  from: BranchUpdateFrom,
  seen: BranchUpdatePreview,
  options: BranchUpdateReadOptions,
  merged: MergedFacts,
): Promise<BranchUpdatePreview> {
  if (
    options.flushDocumentCommits !== true ||
    !seen.consequences.some((entry) => entry.kind === 'documents-pending')
  ) {
    return seen;
  }

  await flushDocumentCommits(engine, {
    workspaceId: target.workspace.workspaceId,
    root: target.root,
  });
  const after = await previewForTarget(engine, target, from, merged);
  assertUpdatable(after);
  if (
    after.integration?.commit !== seen.integration?.commit ||
    after.head === undefined ||
    seen.head === undefined ||
    !(await isAncestor(target.root, seen.head, after.head))
  ) {
    throw staleRefusal(after);
  }

  return after;
}

/** Rechecks the facts the preview pinned and publishes `reserved`, all under the control lock. */
async function reserve(
  engine: SpecFlowEngine,
  operationId: string,
  plan: BranchUpdatePlan,
): Promise<BranchUpdateJournal> {
  const executor = await ownExecutorIdentity();

  return withBranchUpdateLock(engine.context, async () => {
    const registry = await readWorkspaceRegistry(engine.context);
    if (
      registry.revision !== plan.registryRevision ||
      (await resolveCommit(plan.root, 'HEAD')) !== plan.head ||
      (await attachedBranch(plan.root)) !== plan.branch ||
      (await integrationTip(plan.root, plan.integration)) !== plan.integration.commit ||
      (await statusEntries(plan.root)).length > 0 ||
      (await gitOperationState(plan.root)).mergeHead !== undefined
    ) {
      throw branchUpdateError('BRANCH_UPDATE_STALE', STALE_MESSAGE);
    }

    try {
      await assertSharedResourcesAvailable(engine.context, resourcesForBranchUpdate(plan), {
        kind: 'branch-update',
        operationId,
      });
    } catch (error) {
      if (error instanceof SharedResourceError && error.code === 'RESOURCE_CONFLICT') {
        throw branchUpdateError('BRANCH_UPDATE_BLOCKED', error.message, {
          holder: error.holder,
        });
      }

      throw error;
    }

    const now = nowIso();
    const journal: BranchUpdateJournal = {
      version: BRANCH_UPDATE_JOURNAL_VERSION,
      projectId: engine.context.project.projectId,
      operationId,
      stage: 'reserved',
      plan,
      resolvers: [],
      createdAt: now,
      updatedAt: now,
      executor,
    };
    await publishReservedBranchUpdate(engine.context, journal);

    return journal;
  });
}
