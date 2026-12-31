/**
 * The update of a branch by its name from its integration branch. The merge is made without a checkout and
 * only a clean one gets a commit, so there is nothing to continue, to abort or to recover: until the
 * branch moves nothing has changed, and it moves in one step.
 */
import { randomUUID } from 'node:crypto';

import { canonicalJson } from '@nevo/workflow';

import type { SpecFlowEngine } from '../../application';
import { ATTR_SOURCE_MIN_GIT, supportsAttrSource } from '../../git/attr-source';
import { GitCapabilityError } from '../../git/errors';
import { sha256Hex } from '../../hash';
import { withProjectControlLock } from '../../project/control-lock';
import { openVersionControl } from '../../version-control';
import { publishGitFastForward } from '../../version-control/git/integration';
import { isGitLockFileHeld } from '../../version-control/git/ref-locks';
import {
  bridgeOf,
  branchUpdateError,
  branchUpdateMessage,
  COMPARED_PATHS_MAX,
  mergeWithoutCheckout,
  readBranchPreview,
  readChosenUpdate,
  resolveBranchUpdateTarget,
  resourcesOf,
  settingsOfCheckoutMerges,
  type BranchPreview,
  type BranchRef,
  type BranchUpdateBlocker,
  type MergedFacts,
  type NamedBranchTarget,
  type TakenBackChoice,
} from '../branch-update';
import { integrationTip } from '../integration-branch';
import { disabledIntegrationHooksDirectory } from '../lifecycle/git/scratch-directories';
import {
  moveBranchRef,
  obstacleTo,
  uncommittedIn,
  useOf,
  type CheckoutObstacle,
} from './checkout-move';
import { isHeld } from './checkout';
import { moveBlockers, writeBlockers } from './named-branch';

export interface NamedUpdatePreview extends BranchPreview {
  /** Of the branch, what it merges and its checkout: another one refuses the update. */
  readonly fingerprint: string;
}

export interface NamedUpdateRequest {
  readonly branch: string;
  /** The `fingerprint` of the preview the user saw. */
  readonly previewFingerprint: string;
  /** The merged change requests of the branch, as for the preview. */
  readonly merged?: MergedFacts;
  /** The answer about work the preview says was taken back. */
  readonly takenBack?: TakenBackChoice;
}

/** `updated: false`: no branch, file or commit changed. */
export type NamedUpdateResult =
  | { readonly updated: true; readonly from: string; readonly to: string }
  | { readonly updated: false; readonly reason: 'up-to-date' }
  /** The files the merge stops at; `paths` names the first ones of `total`. */
  | {
      readonly updated: false;
      readonly reason: 'conflicts';
      readonly paths: readonly string[];
      readonly total: number;
    }
  | ({ readonly updated: false } & CheckoutObstacle);

export interface NamedUpdateHooks {
  /** The merge commit exists, and nothing points at it. */
  readonly afterMerged?: () => Promise<void>;
}

/** The preview for a branch by its name, with everything that keeps SpecFlow from updating it. */
export async function previewNamedUpdate(
  engine: SpecFlowEngine,
  ref: Exclude<BranchRef, string>,
  readMerged?: () => Promise<MergedFacts>,
): Promise<NamedUpdatePreview> {
  const target = await resolveBranchUpdateTarget(engine, ref);
  const [preview, ofBranch] = await Promise.all([
    readBranchPreview(engine, ref, 'integration', readMerged),
    writeBlockers(engine, target),
  ]);
  const ofGit = await gitBlockers(target, preview.integration?.commit);
  const { blockers: ofUpdate, ...facts } = preview;
  const kinds = new Set(ofUpdate.map(({ kind }) => kind));
  const blockers = [
    ...ofUpdate,
    ...[...ofBranch, ...moveBlockers(target), ...ofGit].filter(({ kind }) => !kinds.has(kind)),
  ];
  const { head, checkout } = target.named;

  return {
    ...facts,
    blockers,
    fingerprint: sha256Hex(
      canonicalJson({ ...facts, blockers, target: { head, checkout: checkout?.root ?? null } }),
    ),
  };
}

/** Why this Git, or its settings, could merge otherwise in a checkout than SpecFlow does without one. */
async function gitBlockers(
  { root: home, named: { name, head, checkout } }: NamedBranchTarget,
  tip: string | undefined,
): Promise<readonly BranchUpdateBlocker[]> {
  const root = checkout === undefined || checkout.worktree.missing ? home : checkout.root;
  const [isSupported, settings] = await Promise.all([
    supportsAttrSource(root),
    settingsOfCheckoutMerges(root, name, { ours: head, theirs: tip }),
  ]);

  return [
    ...(isSupported
      ? []
      : [
          {
            kind: 'git-too-old',
            summary: `An update needs Git ${ATTR_SOURCE_MIN_GIT} or newer.`,
            reason: 'SpecFlow merges without a checkout, which an older Git cannot do reliably.',
            remedy: 'Install a newer Git, or merge with Git.',
          } as const,
        ]),
    ...(settings.length > 0
      ? [
          {
            kind: 'merge-settings',
            summary: `The Git configuration changes how branches are merged: ${settings.join(', ')}.`,
            reason: 'SpecFlow merges without a checkout, where Git does not follow these settings.',
            remedy: 'Merge with Git.',
            settings,
          } as const,
        ]
      : []),
  ];
}

/**
 * Merges the integration branch, as of the last fetch, into the branch when that needs no decision about
 * a file. Refuses with `BRANCH_UPDATE_BLOCKED`, and with `BRANCH_UPDATE_STALE` when the preview is not
 * the one the user saw. A stop before the branch moves leaves objects that nothing names. A branch with
 * a checkout moves with the files there, as in a pull.
 */
export async function updateNamedBranch(
  engine: SpecFlowEngine,
  request: NamedUpdateRequest,
  hooks: NamedUpdateHooks = {},
): Promise<NamedUpdateResult> {
  const { branch, merged = [], takenBack } = request;
  const target = await resolveBranchUpdateTarget(engine, { branch });
  const preview = await previewNamedUpdate(engine, { branch }, () => Promise.resolve(merged));
  assertNotBlocked(preview.blockers);
  if (preview.relation?.upToDate === true) {
    return { updated: false, reason: 'up-to-date' };
  }

  if (preview.fingerprint !== request.previewFingerprint) {
    throw stale();
  }

  // Without one there is a blocker.
  const tip = preview.integration!;
  const integration = { ...tip, commit: tip.commit! };
  const { head } = preview;
  const { root } = target;
  const { checkout } = target.named;
  const operationId = randomUUID();
  const { update, changes } = await readChosenUpdate(
    target,
    { ...preview, integration },
    { base: 'git', merged, ...(takenBack !== undefined ? { takenBack } : {}) },
  );
  const bridge = update && (await bridgeOf(engine, root, operationId, integration, update));
  const theirs = bridge?.commit ?? integration.commit;
  // A worktree can have settings of its own.
  const merge = await mergeWithoutCheckout(checkout?.root ?? root, { ours: head, theirs });
  if ('failed' in merge || (!merge.isClean && merge.conflicts.length === 0)) {
    throw branchUpdateError(
      'BRANCH_UPDATE_BLOCKED',
      'Git could not merge the two branches. Nothing was changed.',
      { reason: 'merge-failed' },
    );
  }

  if (!merge.isClean) {
    const paths = [...new Set(merge.conflicts)].sort();

    return {
      updated: false,
      reason: 'conflicts',
      paths: paths.slice(0, COMPARED_PATHS_MAX),
      total: paths.length,
    };
  }

  const { subject, body, trailers } = branchUpdateMessage({
    plan: {
      branch,
      integration,
      occupants: [],
      base: 'git',
      ...(bridge !== undefined ? { bridge } : {}),
      ...(changes !== undefined ? { merged: changes } : {}),
    },
    conflicts: 0,
    resolvers: [],
    included: 0,
  });
  const to = await openVersionControl(engine).commits.writeMergeCommit({
    root,
    operationId,
    kind: 'branch-update',
    subject,
    body,
    trailerLines: trailers,
    parentHead: head,
    mergeHead: theirs,
    tree: merge.tree,
  });
  await hooks.afterMerged?.();

  const obstacle = await withProjectControlLock(engine.context, async () => {
    const now = await resolveBranchUpdateTarget(engine, { branch });
    assertNotBlocked([...(await writeBlockers(engine, now)), ...moveBlockers(now)]);
    if (
      now.named.head !== head ||
      now.named.checkout?.root !== checkout?.root ||
      now.configRevision !== target.configRevision ||
      (await integrationTip(root, integration)) !== integration.commit
    ) {
      throw stale();
    }

    return moveTo(engine, now, { from: head, to, reflog: `commit (merge): ${subject}` });
  });

  return obstacle ? { updated: false, ...obstacle } : { updated: true, from: head, to };
}

/** Moves the branch to the merge commit, with the files of its checkout. The caller holds the control lock. */
async function moveTo(
  engine: SpecFlowEngine,
  target: NamedBranchTarget,
  { from, to, reflog }: { readonly from: string; readonly to: string; readonly reflog: string },
): Promise<CheckoutObstacle | undefined> {
  const { name: branch, checkout } = target.named;
  const resources = resourcesOf(target, branch);
  if (checkout !== undefined) {
    const { root } = checkout;
    const inUse = (await useOf(engine, { root, resources })) ?? (await uncommittedIn(root));

    return (
      inUse ??
      obstacleTo(async () => {
        await publishGitFastForward({
          root,
          expectedTargetCommit: from,
          expectedTargetBranch: branch,
          disabledHooksDirectory: await disabledIntegrationHooksDirectory(engine),
          sourceCommit: to,
        });

        return true;
      })
    );
  }

  if (await isHeld(engine, resources)) {
    return { reason: 'busy' };
  }

  const { exitCode, stderr } = await moveBranchRef(target.root, { branch, from, to }, reflog);
  if (exitCode === 0) {
    return undefined;
  }

  if (stderr.includes(' but expected ')) {
    return { reason: 'changed-meanwhile' };
  }

  if (isGitLockFileHeld(stderr)) {
    return { reason: 'busy' };
  }

  throw new GitCapabilityError('GIT_OPERATION_FAILED', `Git could not move ${branch}.`);
}

const stale = () =>
  branchUpdateError(
    'BRANCH_UPDATE_STALE',
    'The branch, what it merges or the checkout changed. Check it and update again.',
  );

function assertNotBlocked(blockers: readonly BranchUpdateBlocker[]): void {
  if (blockers.length > 0) {
    throw branchUpdateError(
      'BRANCH_UPDATE_BLOCKED',
      blockers.map(({ summary }) => summary).join(' '),
      { blockers },
    );
  }
}
