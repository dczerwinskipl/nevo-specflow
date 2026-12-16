/**
 * The owner's operations of a branch update (#264): Update, the resolver record, Continue, Abort,
 * Recover and the resumption at Runtime start, plus the status read. Each acts on one checkout's
 * one open update; the journal (stages written before every Git effect) is the claim and the record.
 */
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

import { canonicalJson } from '@nevo/workflow';

import type { SpecFlowEngine } from '../../application';
import { sha256Hex } from '../../hash';
import { judgeExecutor, ownExecutorIdentity } from '../durable';
import { readWorkspaceRegistry } from '../../project/workspace/registry/registry';
import { openVersionControl } from '../../version-control';
import { flushDocumentCommits } from '../documents/queue';
import { assertSharedResourcesAvailable } from '../coordination/resources';
import { SharedResourceError, type ClaimHolder } from '../durable/claims';
import {
  gitOperationState,
  indexChangesAgainst,
  isAncestor,
  readMergeEvidence,
  rerereResolvedPaths,
  resolveCommit,
  stageExactly,
  statusEntries,
  treeOf,
  unmergedPaths,
  worktreeChanges,
  writeIndexTree,
  attachedBranch,
  holdBridge,
  listBridgeRefs,
  releaseBridge,
  workingFileHash,
} from './git';
import {
  BranchUpdateMovedError,
  findBranchUpdateJournal,
  listBranchUpdateJournalsDetailed,
  openBranchUpdateOf,
  publishReservedBranchUpdate,
  readConflictSet,
  readKeptConflicts,
  transitionBranchUpdateJournal,
  transitionBranchUpdateJournalInLock,
  withBranchUpdateLock,
  type KeptConflict,
} from './journal-store';
import { hasConflictMarkers } from './markers';
import { bridgeMessage } from './message';
import { decideFromEvidence } from './evidence';
import {
  BRANCH_UPDATE_JOURNAL_VERSION,
  BRANCH_UPDATE_MAX_INCLUDED,
  BRANCH_UPDATE_MAX_RESOLVER_AGENTS,
  BRANCH_UPDATE_MAX_RESOLVERS,
  BRANCH_UPDATE_STAGE_FACTS,
  branchUpdateError,
  currentResolver,
  resourcesForBranchUpdate,
  type BranchUpdateBase,
  type BranchUpdateJournal,
  type BranchUpdateOutcome,
  type BranchUpdatePlan,
  type BranchUpdateRecoveryFacts,
  type BranchUpdateStage,
  type ConflictEntry,
  type ResolverRecord,
} from './model';
import { backfillCreatedFor } from './created-for';
import { previewForTarget, type BranchUpdatePreview } from './preview';
import {
  assertNoTurn,
  nowIso,
  runAbortStep,
  runConcludeStep,
  runMergeStep,
  runningInProcess,
  settleFromEvidence,
  turnHolder,
  type BranchUpdateHooks,
} from './steps';
import { resolveBranchUpdateTarget, type BranchUpdateTarget } from './target';

/** An update as the owner sees it. */
export interface BranchUpdateOperationView {
  readonly operationId: string;
  readonly specId: string;
  readonly occupants: readonly string[];
  readonly stage: BranchUpdateStage;
  readonly branch: string;
  readonly head: string;
  readonly integration: BranchUpdatePlan['integration'];
  readonly base: BranchUpdateBase;
  readonly bridge?: BranchUpdatePlan['bridge'];
  /** The pinned conflict set C with each path's kind (from `conflicts` on). */
  readonly conflicts: readonly ConflictEntry[];
  readonly resolvers: readonly ResolverRecord[];
  readonly outcome?: BranchUpdateOutcome;
  /** `completed`: the merge commit. */
  readonly sha?: string;
  readonly reason?: string;
  readonly facts?: BranchUpdateRecoveryFacts;
  readonly createdAt: string;
  readonly updatedAt: string;
}

export async function viewOf(
  engine: SpecFlowEngine,
  journal: BranchUpdateJournal,
): Promise<BranchUpdateOperationView> {
  const { plan } = journal;

  return {
    operationId: journal.operationId,
    specId: plan.specId,
    occupants: plan.occupants,
    stage: journal.stage,
    branch: plan.branch,
    head: plan.head,
    integration: plan.integration,
    base: plan.base,
    ...(plan.bridge !== undefined ? { bridge: plan.bridge } : {}),
    conflicts: (await readConflictSet(engine.context, journal)).map(({ path, kind, from }) => ({
      path,
      kind,
      ...(from !== undefined ? { from } : {}),
    })),
    resolvers: journal.resolvers,
    ...(journal.outcome !== undefined ? { outcome: journal.outcome } : {}),
    ...(journal.sha !== undefined ? { sha: journal.sha } : {}),
    ...(journal.reason !== undefined ? { reason: journal.reason } : {}),
    ...(journal.facts !== undefined ? { facts: journal.facts } : {}),
    createdAt: journal.createdAt,
    updatedAt: journal.updatedAt,
  };
}

async function inProcess<T>(operationId: string, action: () => Promise<T>): Promise<T> {
  if (runningInProcess.has(operationId)) {
    throw branchUpdateError('BRANCH_UPDATE_BUSY', 'This branch update is already running.');
  }

  runningInProcess.add(operationId);
  try {
    return await action();
  } finally {
    runningInProcess.delete(operationId);
  }
}

/** The open journal `operationId` of `specId`, or a refusal. */
async function openJournal(
  engine: SpecFlowEngine,
  specId: string,
  operationId: string,
): Promise<BranchUpdateJournal> {
  const journal = await findBranchUpdateJournal(engine.context, operationId);
  if (!journal?.plan.occupants.includes(specId)) {
    throw branchUpdateError('BRANCH_UPDATE_NOT_FOUND', 'There is no such branch update.');
  }

  return journal;
}

// ---------------------------------------------------------------------------------------------
// Status

/** The status of a Specification's branch: the open update when there is one, else the preview. */
export type BranchUpdateStatus =
  | { readonly kind: 'preview'; readonly preview: BranchUpdatePreview }
  | {
      readonly kind: 'operation';
      readonly operation: BranchUpdateOperationView;
      /**
       * What Git shows against the stage, when it differs (someone committed or aborted the merge
       * with plain Git, or the state is unexpected): Recover applies it.
       */
      readonly observed?: 'concluded-outside' | 'aborted-outside' | 'recovery-required' | 'changed';
      /** `conflicts`: what the Engine checks before Continue, with nothing included. */
      readonly readiness?: ContinueReadiness;
    };

/** Options of the update. */
export interface BranchUpdateReadOptions {
  /**
   * Commit the checkout's queued document changes first (S7, the queue's own flush, ignoring the
   * settle period) when the preview names them (`documents-pending`), then check the checkout
   * again. The status read never commits: it names the queued changes instead.
   */
  readonly flushDocumentCommits?: boolean;
}

/**
 * A pure read: the open update with what Git shows against it, or the preview. Queued document
 * changes are named (`documents-pending`), never committed here.
 */
export async function readBranchUpdateStatus(
  engine: SpecFlowEngine,
  specId: string,
): Promise<BranchUpdateStatus> {
  const target = await resolveBranchUpdateTarget(engine, specId);
  const open = await openBranchUpdateOf(engine.context, target.workspace.workspaceId);
  if (open === undefined) {
    return { kind: 'preview', preview: await previewForTarget(engine, target) };
  }

  const operation = await viewOf(engine, open);
  if (BRANCH_UPDATE_STAGE_FACTS[open.stage].mutating) {
    return { kind: 'operation', operation };
  }

  const evidence = await readMergeEvidence(open.plan.root, open.operationId, []);
  const decision = decideFromEvidence(open, evidence);
  const observed =
    decision.action === 'stay'
      ? undefined
      : decision.action === 'completed'
        ? ('concluded-outside' as const)
        : decision.action === 'aborted'
          ? ('aborted-outside' as const)
          : decision.action === 'recovery-required'
            ? ('recovery-required' as const)
            : ('changed' as const);

  return {
    kind: 'operation',
    operation,
    ...(observed !== undefined ? { observed } : {}),
    ...(open.stage === 'conflicts' && observed === undefined
      ? { readiness: await readinessOf(engine, open, {}) }
      : {}),
  };
}

// ---------------------------------------------------------------------------------------------
// Update

export interface BranchUpdateRequest {
  readonly specId: string;
  /** UUID chosen by the caller: the same id replays the same operation. */
  readonly operationId: string;
  readonly base: BranchUpdateBase;
  /** The `fingerprint` of the preview the owner saw. */
  readonly previewFingerprint: string;
  /** The owner confirmed the consequences the preview named as needing confirmation. */
  readonly confirmConsequences?: boolean;
  /**
   * `start-point` only: the owner's explicit assumption that the integration branch already
   * contains the start commit's work, naming that commit (owner decision Q1).
   */
  readonly confirmStartPointIntegrated?: string;
}

export type BranchUpdateResult =
  | { readonly kind: 'up-to-date' }
  | { readonly kind: 'operation'; readonly operation: BranchUpdateOperationView };

/**
 * Updates the branch of `specId`'s checkout from its integration branch: rechecks the preview the
 * owner saw, reserves the journal, merges, and commits a clean merge in the same request. A merge
 * with conflicts stops in `conflicts` and waits for the owner (Continue or Abort).
 */
export async function updateBranch(
  engine: SpecFlowEngine,
  request: BranchUpdateRequest,
  hooks: BranchUpdateHooks = {},
  options: BranchUpdateReadOptions = {},
): Promise<BranchUpdateResult> {
  const replay = await findBranchUpdateJournal(engine.context, request.operationId);
  if (replay !== undefined) {
    if (replay.plan.specId !== request.specId || replay.plan.base !== request.base) {
      throw branchUpdateError(
        'BRANCH_UPDATE_INVALID',
        'This operationId belongs to another branch update.',
      );
    }

    return { kind: 'operation', operation: await viewOf(engine, replay) };
  }

  const target = await resolveBranchUpdateTarget(engine, request.specId);
  // Before the Create journal that proves it expires (the preview only derives it).
  await backfillCreatedFor(engine, target.workspace);
  const seen = await previewForTarget(engine, target);
  assertUpdatable(seen);
  if (seen.relation?.upToDate === true) {
    return { kind: 'up-to-date' };
  }

  if (request.previewFingerprint !== seen.fingerprint) {
    throw staleRefusal(seen);
  }

  const preview = await afterDocumentCommits(engine, target, seen, options);
  if (preview.relation?.upToDate === true) {
    return { kind: 'up-to-date' };
  }

  const head = preview.head!;
  const integration = preview.integration!;
  const integrationCommit = integration.commit!;
  let bridge: BranchUpdatePlan['bridge'];
  let consequences = preview.consequences;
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
        `Confirm that ${integration.branch} already contains the work of ${startPoint.startCommit.slice(0, 12)}: ` +
          `the update takes ${integration.branch}'s version of ${String(startPoint.skipped.length)} files of it.`,
        { startPoint },
      );
    }

    if (startPoint.specRecordsChanged.length > 0) {
      throw branchUpdateError(
        'BRANCH_UPDATE_BLOCKED',
        `${integration.branch} changed this checkout's own Specification records.`,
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
      commit: integrationCommit,
    },
    base: request.base,
    ...(bridge !== undefined ? { bridge } : {}),
    mergeCommit: bridge?.commit ?? integrationCommit,
    configRevision: target.configRevision,
    registryRevision: target.registry.revision,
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

function assertUpdatable(preview: BranchUpdatePreview): void {
  if (preview.blockers.length > 0) {
    throw branchUpdateError(
      'BRANCH_UPDATE_BLOCKED',
      preview.blockers.map((entry) => entry.summary).join(' '),
      { blockers: preview.blockers },
    );
  }
}

const staleRefusal = (preview: BranchUpdatePreview) =>
  branchUpdateError(
    'BRANCH_UPDATE_STALE',
    'The branch, its integration branch or the checkout changed since the preview: review it again.',
    { preview },
  );

/**
 * The preview the update runs on (S7): the one the owner saw, or, when it named queued document
 * changes and the caller asked, the preview after the queue's flush committed them. Those commits
 * are the only change it accepts: the integration tip is the same and HEAD only moved forward from
 * the HEAD the owner saw; the checkout is checked again (blockers, uncommitted files).
 */
async function afterDocumentCommits(
  engine: SpecFlowEngine,
  target: BranchUpdateTarget,
  seen: BranchUpdatePreview,
  options: BranchUpdateReadOptions,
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
  const after = await previewForTarget(engine, target);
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
      (await resolveCommit(plan.root, 'refs/heads/' + plan.integration.branch)) !==
        plan.integration.commit ||
      (await statusEntries(plan.root)).length > 0 ||
      (await gitOperationState(plan.root)).mergeHead !== undefined
    ) {
      throw branchUpdateError(
        'BRANCH_UPDATE_STALE',
        'The branch, its integration branch or the checkout changed since the preview: review it again.',
      );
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

// ---------------------------------------------------------------------------------------------
// Resolver

/**
 * Records `sessionId` as the resolver of the update's conflicts (Resolve with agent): from now on
 * its Turns bound to this operation are admitted in the checkout (`branchUpdateAdmitsTurn`).
 * Choosing another Session adds a record: every resolver stays for the attribution. Refused while
 * a Turn holds the checkout.
 */
export async function recordBranchUpdateResolver(
  engine: SpecFlowEngine,
  input: { readonly specId: string; readonly operationId: string; readonly sessionId: string },
): Promise<BranchUpdateOperationView> {
  if (input.sessionId.length === 0 || input.sessionId.length > 256) {
    throw branchUpdateError('BRANCH_UPDATE_INVALID', 'A Session id is required.');
  }

  const journal = await openJournal(engine, input.specId, input.operationId);
  const next = await transitionBranchUpdateJournal(
    engine.context,
    journal.operationId,
    ['conflicts'],
    'conflicts',
    (current) => {
      if (!addsResolver(current, input.sessionId)) {
        return {};
      }

      return {
        resolvers: [
          ...current.resolvers,
          { sessionId: input.sessionId, recordedAt: nowIso(), agents: [] },
        ],
      };
    },
    nowIso(),
    { beforePublish: () => assertNoTurn(engine, journal.plan.workspaceId, 'BRANCH_UPDATE_BUSY') },
  ).catch(movedToRefusal);

  return viewOf(engine, next);
}

/**
 * The checks {@link recordBranchUpdateResolver} makes, without recording: the update waits in
 * `conflicts`, it can record the Session and no Turn holds the checkout. Resolve with agent runs it
 * before it creates a Session, so a refusal never leaves one behind.
 */
export async function checkBranchUpdateResolver(
  engine: SpecFlowEngine,
  input: { readonly specId: string; readonly operationId: string; readonly sessionId: string },
): Promise<void> {
  const journal = await openJournal(engine, input.specId, input.operationId);
  if (journal.stage !== 'conflicts') {
    throw branchUpdateError(
      'BRANCH_UPDATE_STATE_INVALID',
      `The branch update is ${journal.stage}, not waiting for its conflicts.`,
      { stage: journal.stage },
    );
  }

  addsResolver(journal, input.sessionId);
  await assertNoTurn(engine, journal.plan.workspaceId, 'BRANCH_UPDATE_BUSY');
}

/** Whether recording `sessionId` adds a resolver; refuses when the update holds the most it can. */
function addsResolver(journal: BranchUpdateJournal, sessionId: string): boolean {
  if (currentResolver(journal)?.sessionId === sessionId) {
    return false;
  }

  if (journal.resolvers.length >= BRANCH_UPDATE_MAX_RESOLVERS) {
    throw branchUpdateError(
      'BRANCH_UPDATE_INVALID',
      'This update has recorded the most resolver Sessions it can.',
      { reason: 'resolver-limit' },
    );
  }

  return true;
}

export interface ResolverAgentInput {
  readonly operationId: string;
  readonly sessionId: string;
  /** The Turn being admitted (the resolver record keeps the latest). */
  readonly turnId: string;
  readonly provider: string;
  readonly model?: string;
}

/**
 * Records the agent (provider and model) a Turn of the current resolver Session runs with, and that
 * Turn as the resolver's latest (the UI reads why the agent stopped from its outcome), when the
 * Turn runs (owner decision §8 Q0): never read back from the Session's configuration later. Runs
 * inside the caller's control-lock section: the execution admission of the resolver's Turn records
 * its agent in the same section that publishes the claim (`admitWorkspaceExecution`
 * `beforePublish`), so an admitted Turn's agent is never lost.
 */
export async function recordBranchUpdateResolverAgentInLock(
  engine: SpecFlowEngine,
  input: ResolverAgentInput,
): Promise<void> {
  if (
    input.provider.length === 0 ||
    input.provider.length > 128 ||
    input.turnId.length === 0 ||
    input.turnId.length > 256 ||
    (input.model !== undefined && (input.model.length === 0 || input.model.length > 256))
  ) {
    throw branchUpdateError(
      'BRANCH_UPDATE_INVALID',
      'A Turn and a provider (and a model) are required.',
    );
  }

  await transitionBranchUpdateJournalInLock(
    engine.context,
    input.operationId,
    ['conflicts'],
    'conflicts',
    (current) => {
      const resolver = currentResolver(current);
      if (resolver?.sessionId !== input.sessionId) {
        throw branchUpdateError(
          'BRANCH_UPDATE_STATE_INVALID',
          'The Session is not the resolver of this branch update.',
        );
      }

      const agent = {
        provider: input.provider,
        ...(input.model !== undefined ? { model: input.model } : {}),
      };
      const known = resolver.agents.some(
        (recorded) => recorded.provider === agent.provider && recorded.model === agent.model,
      );
      if (!known && resolver.agents.length >= BRANCH_UPDATE_MAX_RESOLVER_AGENTS) {
        throw branchUpdateError(
          'BRANCH_UPDATE_INVALID',
          'This resolver Session has recorded the most agents it can.',
        );
      }

      return {
        resolvers: [
          ...current.resolvers.slice(0, -1),
          {
            ...resolver,
            agents: known ? resolver.agents : [...resolver.agents, agent],
            turnId: input.turnId,
          },
        ],
      };
    },
    nowIso(),
  ).catch(movedToRefusal);
}

/**
 * The agent Turn that holds the checkout of the open update `operationId` now (its execution claim:
 * the invocation and the Session), or `undefined` once no claim holds it. Stop agent & abort reads
 * it before the stop and as the positive evidence that the Turn's claim was released.
 */
export async function readBranchUpdateTurn(
  engine: SpecFlowEngine,
  input: { readonly specId: string; readonly operationId: string },
): Promise<Extract<ClaimHolder, { kind: 'external' }> | undefined> {
  const journal = await openJournal(engine, input.specId, input.operationId);

  return turnHolder(engine, journal.plan.workspaceId);
}

function movedToRefusal(error: unknown): never {
  if (error instanceof BranchUpdateMovedError) {
    throw branchUpdateError(
      'BRANCH_UPDATE_STATE_INVALID',
      `The branch update is ${error.current.stage}, not waiting for its conflicts.`,
      { stage: error.current.stage },
    );
  }

  throw error;
}

// ---------------------------------------------------------------------------------------------
// Continue

/**
 * Where one conflict stands for Continue, the one rule every client renders:
 * - `open`: a text file with a conflict marker line left;
 * - `resolved`: a text file without markers (Continue stages it), or a conflict whose resolution
 *   is in the index already (staged, or removed with `git rm`);
 * - `choice-required`: a binary, delete/modify or rename conflict as Git left it. No marker can show
 *   it resolved, so Continue refuses it until it is staged or the owner accepts it as it is;
 * - `accepted`: such a conflict the owner accepts as it is (`acceptedAsIs`), recorded in the commit.
 */
export type ConflictResolution = 'open' | 'resolved' | 'choice-required' | 'accepted';

/** One path of the pinned conflict set, as the Engine sees it now. */
export interface ConflictPathState {
  readonly path: string;
  readonly kind: ConflictEntry['kind'];
  readonly resolution: ConflictResolution;
  /** A text file that still has a conflict marker line (`<<<<<<<` or `>>>>>>>`). */
  readonly markers: boolean;
  /** Git still has unmerged index entries for it (the Engine stages it at Continue). */
  readonly unmerged: boolean;
  /** The working file exists (absent: deleted, as chosen or not). */
  readonly present: boolean;
  /**
   * Changed since the conflicts were pinned: the working file differs (a deletion included) or its
   * resolution is staged. Abort discards it, so it needs a confirmation.
   */
  readonly edited: boolean;
}

/** A path outside the conflict set that changed since the merge. */
export interface OutsideChange {
  readonly path: string;
  /** `staged`: its index entry changed; `modified`: its working file; `untracked`: a new file. */
  readonly change: 'staged' | 'modified' | 'untracked';
}

/**
 * What the Engine checks before Continue (technical readiness): it says the merge CAN be concluded,
 * never that it was resolved correctly. That is the owner's judgement, confirmed by naming
 * `reviewFingerprint` (owner decision §8 Q3); the fingerprint changes whenever a file of the
 * conflict set, a changed path outside it or the include set changes.
 */
export interface ContinueReadiness {
  readonly conflicts: readonly ConflictPathState[];
  readonly markersRemaining: readonly string[];
  /** Conflicts no marker can show resolved, neither staged nor accepted: Continue refuses them. */
  readonly choiceRequired: readonly string[];
  /** The conflicts the owner accepts as Git left them. */
  readonly acceptedAsIs: readonly string[];
  /** Accepted paths that are not such a conflict waiting for a choice: the request is invalid. */
  readonly invalidAccept: readonly string[];
  /** Changed paths outside C that are not included: Continue refuses them. */
  readonly outsideChanges: readonly OutsideChange[];
  /** Changed paths outside C the owner included. */
  readonly included: readonly OutsideChange[];
  /** Included paths that did not change, or are in C: the request is invalid. */
  readonly invalidInclude: readonly string[];
  /** An agent Turn holds the checkout. */
  readonly turnRunning: boolean;
  /**
   * Git reported conflicts but left no unmerged entry (rerere staged recorded resolutions): the
   * files rerere resolved, for the owner to review. Present only then; may be empty when Git
   * cannot name them.
   */
  readonly rerereResolved?: readonly string[];
  /**
   * No marker, no conflict waiting for a choice, no outside change that is not included, no Turn:
   * the Engine can conclude the merge.
   */
  readonly ready: boolean;
  readonly reviewFingerprint: string;
}

/** What the owner chose for Continue: the paths outside C included, the conflicts accepted. */
export interface ContinueChoice {
  readonly include?: readonly string[];
  readonly acceptedAsIs?: readonly string[];
}

async function readinessOf(
  engine: SpecFlowEngine,
  journal: BranchUpdateJournal,
  choice: ContinueChoice,
): Promise<ContinueReadiness> {
  return (await assess(engine, journal, choice)).readiness;
}

/** The readiness, and the working file hash of every path its review fingerprint covers. */
async function assess(
  engine: SpecFlowEngine,
  journal: BranchUpdateJournal,
  choice: ContinueChoice,
): Promise<{
  readonly readiness: ContinueReadiness;
  /** The accepted conflicts with their working file's hash (recorded at Continue). */
  readonly kept: readonly KeptConflict[];
  readonly reviewed: ReadonlyMap<string, string | null>;
}> {
  const root = journal.plan.root;
  const conflicts = await readConflictSet(engine.context, journal);
  const inC = new Set(conflicts.map((entry) => entry.path));
  const unmergedNow = new Set(await unmergedPaths(root));
  const acceptSet = new Set(choice.acceptedAsIs ?? []);
  // Accepted at an earlier Continue that was refused or interrupted after staging: still accepted
  // while the working file is the one the owner accepted.
  const kept = new Map(await readKeptConflicts(engine.context, journal));
  const states: ConflictPathState[] = [];
  const hashes: [string, string | null][] = [];
  for (const entry of conflicts) {
    let bytes: Buffer | undefined;
    try {
      bytes = await readFile(join(root, entry.path));
    } catch {
      bytes = undefined;
    }

    const hash = bytes !== undefined ? sha256Hex(bytes) : null;
    const unmerged = unmergedNow.has(entry.path);
    const markers = bytes !== undefined && hasConflictMarkers(bytes);
    states.push({
      path: entry.path,
      kind: entry.kind,
      resolution:
        entry.kind === 'content'
          ? markers
            ? 'open'
            : 'resolved'
          : !unmerged
            ? kept.has(entry.path) && kept.get(entry.path) === hash
              ? 'accepted'
              : 'resolved'
            : acceptSet.has(entry.path)
              ? 'accepted'
              : 'choice-required',
      markers,
      unmerged,
      present: bytes !== undefined,
      edited: hash !== entry.pinned || !unmerged,
    });
    hashes.push([entry.path, hash]);
  }

  const outside = new Map<string, OutsideChange['change']>();
  for (const path of await indexChangesAgainst(root, journal.mergedIndexTree!)) {
    if (!inC.has(path)) {
      outside.set(path, 'staged');
    }
  }

  const worktree = await worktreeChanges(root);
  for (const path of worktree.modified) {
    if (!inC.has(path) && !outside.has(path)) {
      outside.set(path, 'modified');
    }
  }

  for (const path of worktree.untracked) {
    if (!inC.has(path)) {
      outside.set(path, 'untracked');
    }
  }

  const includeSet = new Set(choice.include ?? []);
  const changes = [...outside]
    .map(([path, change]) => ({ path, change }))
    .sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  const outsideChanges = changes.filter((entry) => !includeSet.has(entry.path));
  const included = changes.filter((entry) => includeSet.has(entry.path));
  const invalidInclude = [...includeSet].filter((path) => !outside.has(path)).sort();
  const outsideHashes: [string, string, string | null][] = [];
  for (const entry of changes) {
    outsideHashes.push([entry.path, entry.change, await workingFileHash(root, entry.path)]);
  }

  const markersRemaining = states
    .filter((state) => state.resolution === 'open')
    .map((state) => state.path);
  const choiceRequired = states
    .filter((state) => state.resolution === 'choice-required')
    .map((state) => state.path);
  const acceptedAsIs = states
    .filter((state) => state.resolution === 'accepted')
    .map((state) => state.path);
  const acceptable = new Set(acceptedAsIs);
  const invalidAccept = [...acceptSet].filter((path) => !acceptable.has(path)).sort();
  const hashOf = new Map(hashes);
  const turnRunning = (await turnHolder(engine, journal.plan.workspaceId)) !== undefined;
  const rerereResolved = conflicts.length === 0 ? await rerereResolvedPaths(root) : undefined;

  return {
    readiness: {
      conflicts: states,
      markersRemaining,
      choiceRequired,
      acceptedAsIs,
      invalidAccept,
      outsideChanges,
      included,
      invalidInclude,
      turnRunning,
      ...(rerereResolved !== undefined ? { rerereResolved } : {}),
      // A choice naming what it cannot name (a path resolved meanwhile, an unchanged path) is never
      // ready: the lists say which paths to drop from it.
      ready:
        !turnRunning &&
        markersRemaining.length === 0 &&
        choiceRequired.length === 0 &&
        outsideChanges.length === 0 &&
        invalidAccept.length === 0 &&
        invalidInclude.length === 0,
      reviewFingerprint: sha256Hex(
        canonicalJson({
          operationId: journal.operationId,
          // Every move of the record (a resolver recorded, a Continue that was interrupted or
          // refused) asks for a fresh review.
          revision: journal.updatedAt,
          conflicts: hashes,
          unmerged: states.filter((state) => state.unmerged).map((state) => state.path),
          outside: outsideHashes,
          include: [...includeSet].sort(),
          accepted: acceptedAsIs,
        }),
      ),
    },
    kept: acceptedAsIs.map((path): KeptConflict => [path, hashOf.get(path) ?? null]),
    reviewed: new Map([
      ...hashes,
      ...outsideHashes.map(([path, , hash]): [string, string | null] => [path, hash]),
    ]),
  };
}

/**
 * Inside the commit-initiated publication: what is staged is what the owner reviewed. The index
 * is still the tree written after staging, and every staged path's working file is still the bytes
 * the review fingerprint covered and equals its staged entry (a resolver Turn admitted, or an
 * autosave, between the check and the staging would otherwise be committed unreviewed).
 */
async function assertStagedAsReviewed(
  root: string,
  tree: string,
  paths: readonly string[],
  reviewed: ReadonlyMap<string, string | null>,
): Promise<void> {
  const worktree = await worktreeChanges(root);
  const changed = new Set([...worktree.modified, ...worktree.untracked]);
  for (const path of paths) {
    if (changed.has(path) || (await workingFileHash(root, path)) !== reviewed.get(path)) {
      throw blockedContinue(
        'review-stale',
        'The files changed while they were staged: review them again.',
        [path],
      );
    }
  }

  if ((await writeIndexTree(root)) !== tree) {
    throw blockedContinue(
      'review-stale',
      'The index changed while the merge commit was prepared: review it again.',
    );
  }
}

/** The readiness of Continue for an include set (the UI asks it again when the include set changes). */
export async function readContinueReadiness(
  engine: SpecFlowEngine,
  input: {
    readonly specId: string;
    readonly operationId: string;
  } & ContinueChoice,
): Promise<ContinueReadiness> {
  const journal = await openJournal(engine, input.specId, input.operationId);
  if (journal.stage !== 'conflicts') {
    throw branchUpdateError(
      'BRANCH_UPDATE_STATE_INVALID',
      'The update is not waiting for its conflicts.',
      {
        stage: journal.stage,
      },
    );
  }

  return readinessOf(engine, journal, input);
}

export interface ContinueRequest {
  readonly specId: string;
  readonly operationId: string;
  /** Changed paths outside the conflict set the owner includes in the merge commit (Q2). */
  readonly include?: readonly string[];
  /**
   * Binary, delete/modify or rename conflicts the owner keeps as Git left them in the working tree
   * (a conflict whose resolution is staged needs none). Recorded in the merge commit.
   */
  readonly acceptedAsIs?: readonly string[];
  /** The owner's confirmation that the resolution is correct: the reviewed state's fingerprint. */
  readonly reviewFingerprint: string;
}

/**
 * Concludes the merge on the owner's Continue (design 2.4): checks the readiness, refuses with a
 * reason (`turn-running`, `markers-remaining`, `choice-required`, `outside-changes`,
 * `index-changed`, `unmerged-remaining`, `review-stale`), claims the update exclusively
 * (`staging`) before it stages anything, stages exactly the pinned conflict set and the included
 * paths, and commits.
 */
export async function continueBranchUpdate(
  engine: SpecFlowEngine,
  request: ContinueRequest,
  hooks: BranchUpdateHooks = {},
): Promise<BranchUpdateOperationView> {
  const include = [...new Set(request.include ?? [])];
  const acceptedAsIs = [...new Set(request.acceptedAsIs ?? [])];
  if (include.length > BRANCH_UPDATE_MAX_INCLUDED) {
    throw branchUpdateError('BRANCH_UPDATE_INVALID', 'Too many included paths.');
  }

  const journal = await openJournal(engine, request.specId, request.operationId);
  if (journal.stage !== 'conflicts') {
    throw branchUpdateError(
      journal.stage === 'recovery-required'
        ? 'BRANCH_UPDATE_RECOVERY_REQUIRED'
        : 'BRANCH_UPDATE_STATE_INVALID',
      `The branch update is ${journal.stage}, not waiting for its conflicts.`,
      { stage: journal.stage },
    );
  }

  return inProcess(journal.operationId, async () => {
    // Reconcile first: a merge committed or aborted with plain Git is not continued.
    const reconciled = await settleFromEvidence(engine, journal);
    if (reconciled.stage !== 'conflicts') {
      return viewOf(engine, reconciled);
    }

    await assertNoTurn(engine, journal.plan.workspaceId, 'BRANCH_UPDATE_CONTINUE_BLOCKED');
    if ((await gitOperationState(journal.plan.root)).indexLocked) {
      throw blockedContinue(
        'index-locked',
        'Git holds the index lock of this checkout: retry when it is released.',
      );
    }

    const { readiness, reviewed, kept } = await assess(engine, journal, { include, acceptedAsIs });
    if (readiness.invalidInclude.length > 0) {
      throw branchUpdateError(
        'BRANCH_UPDATE_INVALID',
        'Only changed paths outside the conflicts can be included.',
        { paths: readiness.invalidInclude },
      );
    }

    if (readiness.invalidAccept.length > 0) {
      throw branchUpdateError(
        'BRANCH_UPDATE_INVALID',
        'Only binary, delete/modify or rename conflicts Git left unresolved can be kept as they are.',
        { paths: readiness.invalidAccept },
      );
    }

    if (readiness.markersRemaining.length > 0) {
      throw blockedContinue(
        'markers-remaining',
        `${String(readiness.markersRemaining.length)} files still contain conflict markers.`,
        readiness.markersRemaining,
      );
    }

    if (readiness.choiceRequired.length > 0) {
      throw blockedContinue(
        'choice-required',
        `${String(readiness.choiceRequired.length)} conflicts have no markers to show them resolved: ` +
          'stage the version to keep, or keep the one Git left.',
        readiness.choiceRequired,
      );
    }

    const staged = readiness.outsideChanges.filter((entry) => entry.change === 'staged');
    const changed = readiness.outsideChanges.filter((entry) => entry.change !== 'staged');
    if (changed.length > 0) {
      throw blockedContinue(
        'outside-changes',
        `${String(changed.length)} files changed outside the conflicts: include them in the merge commit, or undo them.`,
        changed.map((entry) => entry.path),
      );
    }

    if (staged.length > 0) {
      throw blockedContinue(
        'index-changed',
        `${String(staged.length)} files outside the conflicts were staged since the merge: include them, or unstage them.`,
        staged.map((entry) => entry.path),
      );
    }

    if (readiness.reviewFingerprint !== request.reviewFingerprint) {
      throw blockedContinue(
        'review-stale',
        'The files or the included paths changed since you reviewed them: review them again.',
      );
    }

    const conflicts = await readConflictSet(engine.context, journal);
    // The exclusive claim first, under the lock that admits a Turn: from here no resolver Turn is
    // admitted and another process sees the update busy. Only then is anything staged.
    const claimed = await transitionBranchUpdateJournal(
      engine.context,
      journal.operationId,
      ['conflicts'],
      'staging',
      { executor: await ownExecutorIdentity() },
      nowIso(),
      {
        guard: (current) => current.updatedAt === journal.updatedAt,
        // Recorded before anything is staged: a staged acceptance no longer looks like one.
        payload: { conflicts, kept },
        beforePublish: () =>
          assertNoTurn(engine, journal.plan.workspaceId, 'BRANCH_UPDATE_CONTINUE_BLOCKED'),
      },
    ).catch((error: unknown) => {
      if (error instanceof BranchUpdateMovedError) {
        throw blockedContinue(
          'review-stale',
          'The branch update changed meanwhile: review it again.',
        );
      }

      throw error;
    });

    // A refusal while staging hands the update back to the owner, who reviews it again.
    const refuse = async (error: unknown): Promise<never> => {
      await transitionBranchUpdateJournal(
        engine.context,
        journal.operationId,
        ['staging'],
        'conflicts',
        { reason: 'staging-refused' },
        nowIso(),
      );

      throw error;
    };

    const staging = [
      ...conflicts.map((entry) => entry.path),
      ...readiness.included.map((entry) => entry.path),
    ];
    await stageExactly(journal.plan.root, staging).catch(refuse);
    await hooks.afterStaged?.();
    const unmerged = await unmergedPaths(journal.plan.root);
    if (unmerged.length > 0) {
      await refuse(
        blockedContinue(
          'unmerged-remaining',
          `${String(unmerged.length)} paths still have unmerged index entries.`,
          unmerged,
        ),
      );
    }

    const tree = await writeIndexTree(journal.plan.root);
    const committing = await transitionBranchUpdateJournal(
      engine.context,
      journal.operationId,
      ['staging'],
      'commit-initiated',
      { commit: { tree } },
      nowIso(),
      {
        guard: (current) => current.updatedAt === claimed.updatedAt,
        payload: {
          conflicts,
          included: readiness.included.map((entry) => entry.path),
          accepted: readiness.acceptedAsIs,
          kept,
        },
        beforePublish: () => assertStagedAsReviewed(journal.plan.root, tree, staging, reviewed),
      },
    ).catch(refuse);

    return viewOf(engine, await runConcludeStep(engine, committing, hooks));
  });
}

function blockedContinue(reason: string, message: string, paths?: readonly string[]) {
  return branchUpdateError('BRANCH_UPDATE_CONTINUE_BLOCKED', message, {
    reason,
    ...(paths !== undefined ? { paths } : {}),
  });
}

// ---------------------------------------------------------------------------------------------
// Abort

/** What Abort verified, and what it left in the checkout (never deleted). */
export interface BranchUpdateAbortReport {
  readonly operation: BranchUpdateOperationView;
  /** HEAD is the commit the update started on. */
  readonly headRestored: boolean;
  /** No merge is in progress any more. */
  readonly mergeStateCleared: boolean;
  /** Untracked files left in the checkout (for example created while resolving). */
  readonly untrackedLeft: readonly string[];
  /** Tracked files that still differ from HEAD. */
  readonly modifiedLeft: readonly string[];
}

/**
 * Aborts the update (`git merge --abort`): allowed while no Turn holds the checkout. When resolution
 * edits exist (a conflict file resolved or staged, a change outside the conflicts) it needs
 * `confirmDestructive`. From `recovery-required` it is allowed only after a recheck confirms Git's
 * own merge state of this update (it then goes back to `conflicts` first).
 */
export async function abortBranchUpdate(
  engine: SpecFlowEngine,
  input: {
    readonly specId: string;
    readonly operationId: string;
    readonly confirmDestructive?: boolean;
  },
  hooks: BranchUpdateHooks = {},
): Promise<BranchUpdateAbortReport> {
  let journal = await openJournal(engine, input.specId, input.operationId);
  if (journal.stage !== 'conflicts' && journal.stage !== 'recovery-required') {
    throw branchUpdateError(
      'BRANCH_UPDATE_STATE_INVALID',
      `The branch update is ${journal.stage}: it cannot be aborted.`,
      { stage: journal.stage },
    );
  }

  return inProcess(journal.operationId, async () => {
    // Git holding the index lock is its own refusal, whatever stage the evidence would decide.
    if ((await gitOperationState(journal.plan.root)).indexLocked) {
      throw indexLockedAbort();
    }

    journal = await settleFromEvidence(engine, journal);
    if (journal.stage === 'recovery-required') {
      throw branchUpdateError(
        'BRANCH_UPDATE_ABORT_BLOCKED',
        "The checkout is not in this update's merge state, so SpecFlow cannot abort it safely. Check the facts and recover it.",
        { reason: 'recovery-unsafe', facts: journal.facts },
      );
    }

    if (journal.stage !== 'conflicts') {
      // Committed or aborted with plain Git meanwhile: nothing left to abort.
      return reportOf(engine, journal);
    }

    // Read early for a clear refusal; the abort's publication checks it again under the lock.
    await assertNoTurn(engine, journal.plan.workspaceId, 'BRANCH_UPDATE_ABORT_BLOCKED');
    if ((await gitOperationState(journal.plan.root)).indexLocked) {
      throw indexLockedAbort();
    }

    const readiness = await readinessOf(engine, journal, {});
    const edits =
      readiness.conflicts.some((state) => state.edited) || readiness.outsideChanges.length > 0;
    if (edits && input.confirmDestructive !== true) {
      throw branchUpdateError(
        'BRANCH_UPDATE_ABORT_BLOCKED',
        'Abort discards the resolution of the conflicts and the changes staged since the merge; ' +
          'untracked files stay. Confirm to abort.',
        {
          reason: 'confirmation-required',
          resolved: readiness.conflicts.filter((state) => state.edited).map((state) => state.path),
          outside: readiness.outsideChanges,
        },
      );
    }

    const settled = await runAbortStep(engine, journal, hooks).catch(movedToRefusal);

    return reportOf(engine, settled);
  });
}

function indexLockedAbort() {
  return branchUpdateError(
    'BRANCH_UPDATE_ABORT_BLOCKED',
    'Git holds the index lock of this checkout: retry when it is released.',
    { reason: 'index-locked' },
  );
}

async function reportOf(
  engine: SpecFlowEngine,
  journal: BranchUpdateJournal,
): Promise<BranchUpdateAbortReport> {
  const root = journal.plan.root;
  const state = await gitOperationState(root);
  const status = await statusEntries(root);

  return {
    operation: await viewOf(engine, journal),
    headRestored: (await resolveCommit(root, 'HEAD')) === journal.plan.head,
    mergeStateCleared: state.mergeHead === undefined,
    untrackedLeft: status.filter((entry) => entry.status === '??').map((entry) => entry.path),
    modifiedLeft: status.filter((entry) => entry.status !== '??').map((entry) => entry.path),
  };
}

// ---------------------------------------------------------------------------------------------
// Recover

/**
 * Check again: decides the update's stage from Git evidence (crash cuts, a merge committed or
 * aborted with plain Git). A stage the Engine was changing Git in is taken over only when the
 * process that ran it is provably gone (`confirmStopped` asserts it where that cannot be proven).
 * `release` ends a `recovery-required` update without any Git effect (SpecFlow stops tracking it),
 * only while no Git operation is in progress in the checkout.
 */
export async function recoverBranchUpdate(
  engine: SpecFlowEngine,
  input: {
    readonly specId: string;
    readonly operationId: string;
    readonly release?: boolean;
    readonly confirmStopped?: boolean;
  },
  hooks: BranchUpdateHooks = {},
): Promise<BranchUpdateOperationView> {
  const journal = await openJournal(engine, input.specId, input.operationId);
  if (BRANCH_UPDATE_STAGE_FACTS[journal.stage].settled) {
    if (journal.plan.bridge !== undefined) {
      await releaseBridge(journal.plan.root, journal.operationId);
    }

    return viewOf(engine, journal);
  }

  return inProcess(journal.operationId, async () => {
    if (journal.plan.bridge !== undefined) {
      await holdBridge(journal.plan.root, journal.operationId, journal.plan.bridge.commit);
    }

    if (input.release === true) {
      if (journal.stage !== 'recovery-required') {
        throw branchUpdateError(
          'BRANCH_UPDATE_STATE_INVALID',
          'Only an update that needs recovery can be released.',
        );
      }

      const state = await gitOperationState(journal.plan.root);
      if (
        state.mergeHead !== undefined ||
        state.otherOperation !== undefined ||
        state.indexLocked
      ) {
        throw branchUpdateError(
          'BRANCH_UPDATE_RECOVERY_REQUIRED',
          'A Git operation is still in progress in this checkout: finish or abort it with Git first.',
          { facts: state },
        );
      }

      const released = await transitionBranchUpdateJournal(
        engine.context,
        journal.operationId,
        ['recovery-required'],
        'aborted',
        { outcome: 'released' },
        nowIso(),
      );

      return viewOf(engine, released);
    }

    if (BRANCH_UPDATE_STAGE_FACTS[journal.stage].mutating && journal.executor !== undefined) {
      const verdict = await judgeExecutor(journal.executor, await ownExecutorIdentity(), {
        activeInProcess: false,
        ...(input.confirmStopped === true ? { confirmStopped: true } : {}),
      });
      if (verdict.kind === 'held') {
        throw branchUpdateError(
          'BRANCH_UPDATE_BUSY',
          'Another SpecFlow process may still be running this update. Retry when it has stopped, ' +
            'or confirm that it has stopped.',
          { executor: verdict.state },
        );
      }
    }

    return viewOf(engine, await settleFromEvidence(engine, journal, hooks));
  });
}

/**
 * At Runtime start: decides every update left in a stage the Engine was changing Git in, from Git
 * evidence. `conflicts` and `recovery-required` wait for the owner. Never throws for one update.
 */
export async function resumeBranchUpdates(
  engine: SpecFlowEngine,
): Promise<readonly BranchUpdateOperationView[]> {
  const resumed: BranchUpdateOperationView[] = [];
  const { journals, unsupported } = await listBranchUpdateJournalsDetailed(engine.context);
  // A bridge ref whose update is not open any more (a crash between settling and its release). A
  // journal this Engine cannot read may still be an open update's: its ref is kept.
  const open = new Set([
    ...journals
      .filter((journal) => !BRANCH_UPDATE_STAGE_FACTS[journal.stage].settled)
      .map((journal) => journal.operationId),
    ...unsupported,
  ]);
  for (const operationId of await listBridgeRefs(engine.workspace.root).catch(() => [])) {
    if (!open.has(operationId)) {
      await releaseBridge(engine.workspace.root, operationId).catch(() => undefined);
    }
  }

  for (const journal of journals) {
    if (!BRANCH_UPDATE_STAGE_FACTS[journal.stage].mutating) {
      continue;
    }

    try {
      resumed.push(
        await recoverBranchUpdate(engine, {
          specId: journal.plan.specId,
          operationId: journal.operationId,
        }),
      );
    } catch {
      // Left for the owner's recovery.
    }
  }

  return resumed;
}
