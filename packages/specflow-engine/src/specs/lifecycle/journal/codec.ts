import { join } from 'node:path';

import type { ResolvedProjectHome } from '../../../project/home/home';
import { MAX_MANAGED_WORKSPACE_SPECIFICATIONS } from '../../../project/workspace/registry/registry';
import { validateSpecificationSlug } from '../../model';
import { isHistoryPathOf } from '../../execution-paths';
import { isFullRef } from '../../../version-control/git/refs';
import { ARCHIVE_FILES_MAX } from '../limits';
import type { CloseCleanupReason } from '../cleanup/model';
import { isClosedFolderName } from '../cleanup/plan';
import { fingerprintCloseIntent, resourcesForClosePlan, type CloseJournal } from '../model';

export const CLOSE_UUID =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;
const SHA = /^[a-f0-9]{64}$/iu;
const COMMIT = /^[a-f0-9]{40}(?:[a-f0-9]{24})?$/u;

export function isCloseJournal(
  context: ResolvedProjectHome,
  value: unknown,
  operationId: string,
): value is CloseJournal {
  if (!isRecord(value) || !isRecord(value.plan)) {
    return false;
  }

  const plan = value.plan;
  // Only durable shape and stage/evidence coherence are checked here.
  // Physical Git, registry and checkout proofs belong to lifecycle operations.
  if (value.reason !== undefined) {
    return false;
  }

  if (
    value.securedWork !== undefined &&
    (plan.kind !== 'specification-close' ||
      plan.gitOff !== undefined ||
      !isConfirmedWork(value.securedWork))
  ) {
    return false;
  }

  if (value.cleanup !== undefined && !isCleanup(value.cleanup, plan, String(value.stage))) {
    return false;
  }

  if (plan.via !== undefined || value.request !== undefined) {
    return isRequestCloseJournal(context, value, plan, operationId);
  }

  if (plan.gitOff !== undefined || value.archiveMove !== undefined) {
    return isGitOffCloseJournal(context, value, plan, operationId);
  }

  const awaitingIntegration = value.stage === 'archived-linked-awaiting-integration';
  if (
    awaitingIntegration &&
    (value.outcome !== 'archived-linked-awaiting-integration' ||
      plan.kind !== 'specification-close')
  ) {
    return false;
  }

  const archiveOnlyCompleted =
    value.stage === 'completed' &&
    plan.kind === 'specification-close' &&
    isRecord(plan.source) &&
    (plan.source.instanceId === undefined || plan.integrateToTargetBranch === false);
  const afterRebind =
    value.stage === 'binding-rebound' ||
    value.stage === 'disposal-initiated' ||
    (value.stage === 'completed' && !archiveOnlyCompleted);
  if (afterRebind) {
    const linkedSpecification =
      plan.kind === 'specification-close' &&
      isRecord(plan.source) &&
      typeof plan.source.instanceId === 'string' &&
      plan.integrateToTargetBranch === true;
    if (
      (plan.kind !== 'worktree-close' && plan.kind !== 'workspace-close' && !linkedSpecification) ||
      typeof value.reboundRevision !== 'number' ||
      !Number.isSafeInteger(value.reboundRevision) ||
      typeof plan.registryRevision !== 'number' ||
      value.reboundRevision <= plan.registryRevision ||
      (value.stage === 'completed'
        ? value.outcome !==
          (keepsWorktree(value.cleanup)
            ? 'integrated-worktree-kept'
            : linkedSpecification
              ? 'integrated-and-removed'
              : 'worktree-integrated-and-removed')
        : value.outcome !== undefined)
    ) {
      return false;
    }
  } else if (archiveOnlyCompleted) {
    const expected =
      isRecord(plan.source) && plan.source.instanceId !== undefined
        ? 'archive-only-closed'
        : 'archived-in-primary';
    if (value.outcome !== expected || value.reboundRevision !== undefined) {
      return false;
    }
  } else if (
    !awaitingIntegration &&
    (value.outcome !== undefined || value.reboundRevision !== undefined)
  ) {
    return false;
  }

  if (value.stage === 'reserved') {
    if (
      value.integration !== undefined ||
      value.scratch !== undefined ||
      value.archive !== undefined
    ) {
      return false;
    }
  } else if (
    value.stage === 'archive-initiated' ||
    value.stage === 'archive-commit-initiated' ||
    value.stage === 'archive-committed' ||
    archiveOnlyCompleted
  ) {
    if (value.integration !== undefined || value.scratch !== undefined) {
      return false;
    }

    if (
      !isArchiveEvidence(
        value.archive,
        plan,
        archiveOnlyCompleted ? 'archive-committed' : String(value.stage),
      )
    ) {
      return false;
    }
  } else if (
    value.stage === 'integration-preparation-initiated' ||
    value.stage === 'integration-scratch-initiated' ||
    value.stage === 'integration-scratch-candidate' ||
    value.stage === 'integration-scratch-conflict' ||
    value.stage === 'integration-publish-initiated' ||
    value.stage === 'integration-verified' ||
    awaitingIntegration ||
    afterRebind
  ) {
    if (plan.kind === 'specification-close' && value.archive === undefined) {
      return false;
    }

    if (
      value.archive !== undefined &&
      !isArchiveEvidence(value.archive, plan, 'archive-committed')
    ) {
      return false;
    }

    if (
      awaitingIntegration &&
      (value.archive === undefined || value.reboundRevision !== undefined)
    ) {
      return false;
    }

    // An archive settled before its integration was prepared records none.
    if (
      !(awaitingIntegration && value.integration === undefined && value.scratch === undefined) &&
      !isIntegrationPreparation(value.integration, plan, String(value.stage), value.archive)
    ) {
      return false;
    }

    if (
      awaitingIntegration &&
      isRecord(value.scratch) &&
      (!isRecord(value.integration) || value.integration.relationship !== 'divergent')
    ) {
      return false;
    }

    if (!isIntegrationScratch(context, operationId, value.scratch, String(value.stage))) {
      return false;
    }

    if (
      (value.stage === 'integration-publish-initiated' ||
        value.stage === 'integration-verified' ||
        afterRebind) &&
      isRecord(value.integration)
    ) {
      if (plan.finishAfterExternalMerge === true) {
        // No scratch is ever created for an externally-merged finish (#157): `relationship` stays
        // at its true, ancestry-derived value (typically `divergent`) without a scratch to match.
        if (value.scratch !== undefined) {
          return false;
        }
      } else if ((value.integration.relationship === 'divergent') !== isRecord(value.scratch)) {
        return false;
      }
    }

    if (
      (value.stage === 'integration-verified' || afterRebind) &&
      isRecord(value.integration) &&
      value.integration.relationship === 'divergent' &&
      isRecord(value.scratch) &&
      value.integration.publishedCommit !== value.scratch.candidateCommit
    ) {
      return false;
    }
  } else {
    return false;
  }

  return isPlanOfThisClose(context, value, plan, operationId);
}

/** The identity, the intent and the resources of a Close with Git, whatever its stage. */
function isPlanOfThisClose(
  context: ResolvedProjectHome,
  value: Record<string, unknown>,
  plan: Record<string, unknown>,
  operationId: string,
): boolean {
  if (
    value.version !== 1 ||
    value.projectId !== context.project.projectId ||
    value.gitInstanceId !== context.project.gitInstanceId ||
    plan.operationId !== operationId ||
    !CLOSE_UUID.test(operationId) ||
    (plan.kind !== 'worktree-close' &&
      plan.kind !== 'workspace-close' &&
      plan.kind !== 'specification-close') ||
    typeof plan.specId !== 'string' ||
    !isCoherentOccupants(plan) ||
    !CLOSE_UUID.test(plan.specId) ||
    typeof plan.fingerprint !== 'string' ||
    !SHA.test(plan.fingerprint) ||
    typeof plan.slug !== 'string' ||
    (plan.location !== 'active' && plan.location !== 'archive') ||
    typeof plan.registryRevision !== 'number' ||
    !Number.isSafeInteger(plan.registryRevision) ||
    (plan.bindingGeneration !== undefined &&
      (typeof plan.bindingGeneration !== 'number' ||
        !Number.isSafeInteger(plan.bindingGeneration))) ||
    !isWorkspace(plan.source) ||
    (plan.target !== undefined && !isWorkspace(plan.target)) ||
    (plan.targetBranch !== undefined && typeof plan.targetBranch !== 'string') ||
    (plan.integrateToTargetBranch !== undefined &&
      typeof plan.integrateToTargetBranch !== 'boolean') ||
    (plan.finishAfterExternalMerge !== undefined &&
      typeof plan.finishAfterExternalMerge !== 'boolean') ||
    (plan.configRevision !== undefined &&
      (typeof plan.configRevision !== 'string' || !SHA.test(plan.configRevision))) ||
    !Array.isArray(plan.resources)
  ) {
    return false;
  }

  if (!isCoherentCloseScope(plan)) {
    return false;
  }

  const resources: readonly unknown[] = plan.resources;
  if (
    resources.length === 0 ||
    !resources.every(
      (resource): resource is string => typeof resource === 'string' && resource.length > 0,
    )
  ) {
    return false;
  }

  const resourceNames: readonly string[] = resources;
  if (
    new Set(resourceNames).size !== resourceNames.length ||
    resourceNames.some((resource, index) => index > 0 && resourceNames[index - 1]! >= resource)
  ) {
    return false;
  }

  const intent =
    plan.kind === 'workspace-close'
      ? { kind: 'workspace-close' as const, operationId, workspaceId: String(plan.workspaceId) }
      : plan.kind === 'worktree-close'
        ? {
            kind: 'worktree-close' as const,
            operationId,
            specId: plan.specId,
            finishAfterExternalMerge: plan.finishAfterExternalMerge === true,
          }
        : {
            // Specification Close never carries finishAfterExternalMerge (owner decision
            // 2026-11-20): `isCoherentCloseScope` below already rejects any plan that has it.
            kind: 'specification-close' as const,
            operationId,
            specId: plan.specId,
            integrateToTargetBranch: plan.integrateToTargetBranch ?? false,
          };
  if (plan.fingerprint !== fingerprintCloseIntent(intent)) {
    return false;
  }

  // Reconstitute only the fields needed for derived ownership: the complete
  // journal is not trusted until all pinned identities/resources agree.
  const verifiedPlan = plan as unknown as CloseJournal['plan'];

  return (
    resourceNames.join('\0') ===
    resourcesForClosePlan(verifiedPlan, context.project.projectId).join('\0')
  );
}

/**
 * Reject journals that claim integration but omit the destination checkout:
 * accepting them would allow resource under-reservation on a shared Git ref.
 * For archive-only linked Specs, the destination must not be pinned at all.
 */
function isCoherentCloseScope(plan: Record<string, unknown>): boolean {
  if (!isRecord(plan.source)) {
    return false;
  }

  const linked = plan.source.instanceId !== undefined;
  if (plan.via !== undefined) {
    return (
      plan.via === 'pull-request' &&
      plan.kind === 'specification-close' &&
      plan.location === 'active' &&
      linked &&
      plan.integrateToTargetBranch === true &&
      plan.finishAfterExternalMerge === undefined &&
      plan.target === undefined &&
      typeof plan.targetBranch === 'string' &&
      plan.targetBranch !== '' &&
      plan.targetBranch !== plan.source.branch &&
      plan.configRevision !== undefined
    );
  }

  if (plan.kind === 'worktree-close' || plan.kind === 'workspace-close') {
    if (!linked || plan.integrateToTargetBranch !== undefined) {
      return false;
    }
  } else if (plan.kind === 'specification-close') {
    if ((typeof plan.integrateToTargetBranch === 'boolean') !== linked) {
      return false;
    }

    if (plan.location !== 'active') {
      return false;
    }

    // Specification Close never supports finishAfterExternalMerge (owner decision 2026-11-20): its
    // contract requires the canonical Specification to end up archived at the destination, which
    // this mode never proves (it skips merge/integration entirely). Only Worktree Close may use it.
    if (plan.finishAfterExternalMerge !== undefined) {
      return false;
    }
  }

  const integrate =
    plan.kind === 'worktree-close' ||
    plan.kind === 'workspace-close' ||
    plan.integrateToTargetBranch === true;
  const needsTarget = integrate || !linked;
  if (!needsTarget) {
    return (
      plan.target === undefined &&
      plan.targetBranch === undefined &&
      plan.configRevision === undefined
    );
  }

  if (!isRecord(plan.target) || !isWorkspace(plan.target)) {
    return false;
  }

  return (
    typeof plan.targetBranch === 'string' &&
    plan.targetBranch === plan.target.branch &&
    ((typeof plan.configRevision === 'string' && SHA.test(plan.configRevision)) ||
      (linked && plan.configRevision === undefined)) &&
    (linked
      ? plan.source.workspaceId !== plan.target.workspaceId
      : plan.source.workspaceId === plan.target.workspaceId)
  );
}

/**
 * A Specification Close with Git off (`GitOffClosePlan`): `reserved`, then `archive-initiated`
 * with the pinned archive move, then `completed` as `archived-without-git`. It never carries Git
 * evidence, a target, integration or scratch state, and claims only its Specification and checkout.
 */
function isGitOffCloseJournal(
  context: ResolvedProjectHome,
  value: Record<string, unknown>,
  plan: Record<string, unknown>,
  operationId: string,
): boolean {
  const source = plan.source;
  if (
    value.version !== 1 ||
    value.projectId !== context.project.projectId ||
    value.gitInstanceId !== context.project.gitInstanceId ||
    plan.gitOff !== true ||
    plan.kind !== 'specification-close' ||
    plan.operationId !== operationId ||
    !CLOSE_UUID.test(operationId) ||
    typeof plan.specId !== 'string' ||
    !CLOSE_UUID.test(plan.specId) ||
    typeof plan.fingerprint !== 'string' ||
    plan.fingerprint !==
      fingerprintCloseIntent({
        kind: 'specification-close',
        operationId,
        specId: plan.specId,
        integrateToTargetBranch: false,
      }) ||
    // Specification Close never carries finishAfterExternalMerge at all (owner decision
    // 2026-11-20), Git-off included: excluded by the type system (neither `CloseIntent`'s
    // specification-close member nor `GitOffClosePlan` has the field).
    plan.finishAfterExternalMerge !== undefined ||
    typeof plan.slug !== 'string' ||
    !isCanonicalSlug(plan.slug) ||
    plan.location !== 'active' ||
    typeof plan.registryRevision !== 'number' ||
    !Number.isSafeInteger(plan.registryRevision) ||
    (plan.bindingGeneration !== undefined &&
      (typeof plan.bindingGeneration !== 'number' ||
        !Number.isSafeInteger(plan.bindingGeneration))) ||
    !isRecord(source) ||
    Object.keys(source).some(
      (key) => key !== 'workspaceId' && key !== 'root' && key !== 'instanceId',
    ) ||
    typeof source.workspaceId !== 'string' ||
    !CLOSE_UUID.test(source.workspaceId) ||
    typeof source.root !== 'string' ||
    (source.instanceId !== undefined &&
      (typeof source.instanceId !== 'string' || !CLOSE_UUID.test(source.instanceId))) ||
    // Archive only: `false` for a linked checkout, absent in the primary.
    plan.integrateToTargetBranch !== (source.instanceId !== undefined ? false : undefined) ||
    typeof plan.configRevision !== 'string' ||
    !SHA.test(plan.configRevision) ||
    plan.target !== undefined ||
    plan.targetBranch !== undefined ||
    plan.workspaceId !== undefined ||
    plan.occupants !== undefined ||
    value.archive !== undefined ||
    value.integration !== undefined ||
    value.scratch !== undefined ||
    value.reboundRevision !== undefined ||
    !Array.isArray(plan.resources)
  ) {
    return false;
  }

  if (value.stage === 'reserved') {
    if (value.archiveMove !== undefined || value.outcome !== undefined) {
      return false;
    }
  } else if (value.stage === 'archive-initiated' || value.stage === 'completed') {
    if (
      !isArchiveMove(value.archiveMove, plan.slug, MOVE_KEYS) ||
      value.outcome !== (value.stage === 'completed' ? 'archived-without-git' : undefined)
    ) {
      return false;
    }
  } else {
    return false;
  }

  const verifiedPlan = plan as unknown as CloseJournal['plan'];
  const resources: readonly unknown[] = plan.resources;

  return (
    resources.join('\0') ===
    resourcesForClosePlan(verifiedPlan, context.project.projectId).join('\0')
  );
}

const MERGED_PARTS = ['prepared', 'pushed?', 'changeRequest?', 'merged'];

/** The parts of `request` each stage has to have or may have (`?`). Any other is not coherent. */
const REQUEST_PARTS: Readonly<Record<string, readonly string[]>> = {
  reserved: [],
  'archive-prepared': ['prepared', 'pushed?', 'changeRequest?'],
  'request-initiated': ['prepared', 'pushed'],
  'request-waiting': ['prepared', 'pushed', 'changeRequest?', 'quiet?'],
  'merge-initiated': ['prepared', 'pushed', 'changeRequest', 'merge', 'quiet?'],
  'merge-confirmed': MERGED_PARTS,
  'main-level-initiated': [...MERGED_PARTS, 'level'],
  'binding-rebound': MERGED_PARTS,
  'disposal-initiated': MERGED_PARTS,
  completed: MERGED_PARTS,
  'cancel-initiated': ['prepared', 'pushed?', 'changeRequest?', 'closedAt?'],
};
const REQUEST_PART_NAMES = [
  'prepared',
  'pushed',
  'changeRequest',
  'merge',
  'merged',
  'level',
  'closedAt',
  'quiet',
];

/**
 * A Specification Close through a change request (`plan.via`). It never carries the evidence of a merge
 * made here, and nothing it carries is accepted without `via`: a journal of either way stays one.
 */
function isRequestCloseJournal(
  context: ResolvedProjectHome,
  value: Record<string, unknown>,
  plan: Record<string, unknown>,
  operationId: string,
): boolean {
  const { stage, request } = value;
  const parts =
    typeof stage === 'string' && Object.hasOwn(REQUEST_PARTS, stage)
      ? REQUEST_PARTS[stage]
      : undefined;
  if (
    parts === undefined ||
    plan.via !== 'pull-request' ||
    plan.gitOff !== undefined ||
    value.archiveMove !== undefined ||
    value.archive !== undefined ||
    value.integration !== undefined ||
    value.scratch !== undefined ||
    // It removes a worktree, so the files there were decided about.
    value.cleanup === undefined ||
    !isRecord(request) ||
    !isArchiveRequest(request, plan, operationId) ||
    REQUEST_PART_NAMES.some((name) =>
      request[name] === undefined
        ? parts.includes(name)
        : !parts.includes(name) && !parts.includes(name + '?'),
    )
  ) {
    return false;
  }

  const isRebound =
    stage === 'binding-rebound' || stage === 'disposal-initiated' || stage === 'completed';
  const outcome =
    stage !== 'completed'
      ? undefined
      : keepsWorktree(value.cleanup)
        ? 'integrated-worktree-kept'
        : 'integrated-and-removed';

  return (
    value.outcome === outcome &&
    (isRebound
      ? Number.isSafeInteger(value.reboundRevision) &&
        (value.reboundRevision as number) > (plan.registryRevision as number)
      : value.reboundRevision === undefined) &&
    isPlanOfThisClose(context, value, plan, operationId)
  );
}

/** The shape of every part; which of them a stage has is {@link REQUEST_PARTS}. */
function isArchiveRequest(
  request: Record<string, unknown>,
  plan: Record<string, unknown>,
  operationId: string,
): boolean {
  const {
    prepared,
    changeRequest,
    branchRequest,
    merge,
    refusedMerge,
    merged,
    level,
    quiet,
    standing,
  } = request;

  return (
    isTime(request.startedAt) &&
    typeof request.startedBy === 'string' &&
    request.startedBy !== '' &&
    isCommit(request.since) &&
    isCommit(request.archiveTree) &&
    isInventoryOf(request.activeFiles, 'specs/active/' + String(plan.slug)) &&
    typeof request.branch === 'string' &&
    // Pushed to: never a branch that somebody else works on.
    request.branch.startsWith('specflow/archive-') &&
    request.branch.endsWith('-' + operationId.slice(0, 8)) &&
    isFullRef('refs/heads/' + request.branch) &&
    (prepared === undefined ||
      (isRecord(prepared) && isCommit(prepared.commit) && isCommit(prepared.base))) &&
    (request.pushed === undefined || isCommit(request.pushed)) &&
    (changeRequest === undefined || isRequestLink(changeRequest)) &&
    (branchRequest === undefined ||
      (isRequestLink(branchRequest) &&
        isCommit(branchRequest.headCommit) &&
        (branchRequest.outcome === undefined ||
          ['closed', 'new-commits', 'not-closed'].includes(branchRequest.outcome as string)))) &&
    (merge === undefined ||
      (isRecord(merge) && merge.headCommit === request.pushed && isTime(merge.startedAt))) &&
    (refusedMerge === undefined ||
      (isRecord(refusedMerge) &&
        isCommit(refusedMerge.headCommit) &&
        isTime(refusedMerge.at) &&
        typeof refusedMerge.reason === 'string')) &&
    (merged === undefined || (isRecord(merged) && isCommit(merged.commit) && isTime(merged.at))) &&
    (level === undefined ||
      (isRecord(level) &&
        isCommit(level.from) &&
        isCommit(level.to) &&
        typeof level.workspaceId === 'string' &&
        CLOSE_UUID.test(level.workspaceId))) &&
    (request.closedAt === undefined || isTime(request.closedAt)) &&
    (quiet === undefined ||
      (isRecord(quiet) &&
        ['not-started', 'waiting'].includes(quiet.ci as string) &&
        isTime(quiet.since))) &&
    (standing === undefined || isStanding(standing))
  );
}

const isRequestLink = (value: unknown): value is Record<string, unknown> =>
  isRecord(value) &&
  isCount(value.number) &&
  typeof value.url === 'string' &&
  /^https?:\/\//u.test(value.url);

/** It is only shown, so a `kind` this code does not know is no reason to refuse every journal. */
const isStanding = (value: unknown): boolean =>
  isRecord(value) &&
  typeof value.kind === 'string' &&
  value.kind !== '' &&
  isTime(value.at) &&
  (value.retryAt === undefined || isTime(value.retryAt)) &&
  (value.failedLooks === undefined || isCount(value.failedLooks)) &&
  (value.reason === undefined || typeof value.reason === 'string') &&
  (value.detail === undefined || typeof value.detail === 'string') &&
  (value.paths === undefined ||
    (Array.isArray(value.paths) && value.paths.every((path) => typeof path === 'string'))) &&
  (value.count === undefined || isCount(value.count));

const isCommit = (value: unknown): boolean => typeof value === 'string' && COMMIT.test(value);

const isCount = (value: unknown): boolean => Number.isSafeInteger(value) && (value as number) > 0;

const isTime = (value: unknown): boolean =>
  typeof value === 'string' && !Number.isNaN(Date.parse(value));

function isArchiveEvidence(value: unknown, plan: Record<string, unknown>, stage: string): boolean {
  if (
    plan.kind !== 'specification-close' ||
    plan.location !== 'active' ||
    !isRecord(plan.source) ||
    !isRecord(value) ||
    typeof value.sourceCommit !== 'string' ||
    value.sourceCommit !== plan.source.head ||
    typeof plan.slug !== 'string' ||
    !isArchiveMove(value, plan.slug, ARCHIVE_EVIDENCE_KEYS)
  ) {
    return false;
  }

  const id = /^[a-f0-9]{40}(?:[a-f0-9]{24})?$/iu;
  if (stage === 'archive-committed') {
    return (
      typeof value.committedHead === 'string' &&
      id.test(value.committedHead) &&
      typeof value.committedTree === 'string' &&
      id.test(value.committedTree)
    );
  }

  return value.committedHead === undefined && value.committedTree === undefined;
}

/** The pinned move of `specs/active/<slug>` to `specs/archive/<slug>`: its ordered file inventory. */
const MOVE_KEYS = ['sourcePath', 'destinationPath', 'files', 'archivedManifestSha256'];
const ARCHIVE_EVIDENCE_KEYS = [...MOVE_KEYS, 'sourceCommit', 'committedHead', 'committedTree'];

/** Only `keys`, so a journal cannot carry evidence its plan does not have. */
const WORK_REF = /^refs\/nevo\/(?:discarded|restore-requested)\/[^\s]+$/u;
const OBJECT_ID = /^[0-9a-f]{40}(?:[0-9a-f]{24})?$/u;

/** The confirmed secured work of a Specification Close: refs with the sha each held. */
function isConfirmedWork(value: unknown): boolean {
  return (
    Array.isArray(value) &&
    value.length <= 1000 &&
    value.every(
      (item) =>
        isRecord(item) &&
        hasOnlyKeys(item, ['ref', 'sha']) &&
        typeof item.ref === 'string' &&
        WORK_REF.test(item.ref) &&
        typeof item.sha === 'string' &&
        OBJECT_ID.test(item.sha),
    )
  );
}

function keepsWorktree(cleanup: unknown): boolean {
  return isRecord(cleanup) && isRecord(cleanup.files) && cleanup.files.worktree === 'keep';
}

const CLEANUP_REASONS: ReadonlySet<unknown> = new Set<CloseCleanupReason>([
  'files-in-use',
  'files-need-decision',
  'worktree-changed',
  'interrupted',
]);

/** The removal of the worktree: only a Close that integrates a linked checkout has one. */
function isCleanup(value: unknown, plan: Record<string, unknown>, stage: string): boolean {
  return (
    isRecord(value) &&
    hasOnlyKeys(value, ['folder', 'files', 'attempt', 'settled', 'pending']) &&
    plan.gitOff === undefined &&
    isRecord(plan.source) &&
    plan.source.instanceId !== undefined &&
    (plan.kind !== 'specification-close' || plan.integrateToTargetBranch === true) &&
    isClosedFolderName(value.folder) &&
    (value.files === undefined || isFilesChoice(value.files)) &&
    (stage === 'disposal-initiated' ||
      (value.attempt === undefined &&
        value.settled === undefined &&
        value.pending === undefined)) &&
    (value.attempt === undefined ||
      (typeof value.attempt === 'string' && CLOSE_UUID.test(value.attempt))) &&
    (value.settled === undefined || value.settled === true) &&
    (value.pending === undefined ||
      (isRecord(value.pending) &&
        hasOnlyKeys(value.pending, ['reason', 'code']) &&
        CLEANUP_REASONS.has(value.pending.reason) &&
        (value.pending.code === undefined || typeof value.pending.code === 'string')))
  );
}

function isFilesChoice(value: unknown): boolean {
  return (
    isRecord(value) &&
    (value.worktree === 'keep'
      ? hasOnlyKeys(value, ['worktree'])
      : value.worktree === 'remove' &&
        hasOnlyKeys(value, ['worktree', 'delete', 'seen']) &&
        typeof value.seen === 'string' &&
        SHA.test(value.seen) &&
        Array.isArray(value.delete) &&
        value.delete.every((path) => typeof path === 'string'))
  );
}

function hasOnlyKeys(value: Record<string, unknown>, keys: readonly string[]): boolean {
  return Object.keys(value).every((key) => keys.includes(key));
}

function isArchiveMove(
  value: unknown,
  slug: string,
  keys: readonly string[],
): value is Record<string, unknown> {
  if (
    !isRecord(value) ||
    !hasOnlyKeys(value, keys) ||
    value.sourcePath !== 'specs/active/' + slug ||
    value.destinationPath !== 'specs/archive/' + slug ||
    typeof value.archivedManifestSha256 !== 'string' ||
    !SHA.test(value.archivedManifestSha256) ||
    typeof value.sourcePath !== 'string' ||
    typeof value.destinationPath !== 'string'
  ) {
    return false;
  }

  return isInventoryOf(value.files, value.sourcePath);
}

/** The ordered files of the Specification folder `sourcePath`, its manifest among them. */
function isInventoryOf(value: unknown, sourcePath: string): boolean {
  if (!Array.isArray(value) || value.length === 0) {
    return false;
  }

  const files: readonly unknown[] = value;
  const counted = files.filter(
    (file) =>
      !(
        isRecord(file) &&
        typeof file.relativePath === 'string' &&
        isHistoryPathOf(sourcePath, file.relativePath)
      ),
  );
  if (counted.length > ARCHIVE_FILES_MAX) {
    return false;
  }

  const manifestPath = sourcePath + '/specification.yaml';
  const valid = files.every((file, index) => {
    if (
      !isRecord(file) ||
      !hasOnlyKeys(file, ['relativePath', 'sha256']) ||
      typeof file.relativePath !== 'string' ||
      !file.relativePath.startsWith(sourcePath + '/') ||
      file.relativePath.includes('\\') ||
      file.relativePath.split('/').some((part) => !part || part === '.' || part === '..') ||
      typeof file.sha256 !== 'string' ||
      !SHA.test(file.sha256)
    ) {
      return false;
    }

    const previous = index === 0 ? undefined : files[index - 1];

    return (
      index === 0 ||
      (isRecord(previous) &&
        typeof previous.relativePath === 'string' &&
        previous.relativePath < file.relativePath)
    );
  });
  if (!valid) {
    return false;
  }

  return files.some((file) => isRecord(file) && file.relativePath === manifestPath);
}

function isIntegrationPreparation(
  value: unknown,
  plan: Record<string, unknown>,
  stage: string,
  archive?: unknown,
): boolean {
  // Linked Worktree closure may integrate the originally pinned source HEAD.
  // Linked Specification closure must first commit archive effects and pin
  // its NEW integrationSourceCommit. T11 deliberately cannot skip that step.
  if (
    (plan.kind !== 'worktree-close' &&
      plan.kind !== 'workspace-close' &&
      plan.kind !== 'specification-close') ||
    !isRecord(plan.source) ||
    !isRecord(plan.target)
  ) {
    return false;
  }

  if (
    plan.kind === 'specification-close' &&
    (!isRecord(archive) ||
      typeof archive.committedHead !== 'string' ||
      archive.sourceCommit !== plan.source.head)
  ) {
    return false;
  }

  if (
    (plan.kind === 'worktree-close' || plan.kind === 'workspace-close') &&
    archive !== undefined
  ) {
    return false;
  }

  if (!isRecord(value)) {
    return false;
  }

  const sha = /^[a-f0-9]{40}(?:[a-f0-9]{24})?$/iu;
  const published = value.publishedCommit;
  if (
    stage === 'integration-preparation-initiated' ||
    stage === 'archived-linked-awaiting-integration'
  ) {
    if (published !== undefined) {
      return false;
    }
  } else if (
    stage === 'integration-scratch-initiated' ||
    stage === 'integration-scratch-candidate' ||
    stage === 'integration-scratch-conflict'
  ) {
    if (value.relationship !== 'divergent' || published !== undefined) {
      return false;
    }
  } else if (stage === 'integration-publish-initiated') {
    if (value.relationship === 'already-integrated' || published !== undefined) {
      return false;
    }
  } else if (
    stage === 'integration-verified' ||
    stage === 'binding-rebound' ||
    stage === 'disposal-initiated' ||
    stage === 'completed'
  ) {
    if (plan.finishAfterExternalMerge === true) {
      // No merge/fast-forward ever runs for this mode: the published commit is always the
      // destination's own (unchanged) HEAD, regardless of `relationship`'s true ancestry value.
      if (published !== value.targetCommit) {
        return false;
      }
    } else if (
      value.relationship !== 'divergent' &&
      published !==
        (value.relationship === 'fast-forward' ? value.sourceCommit : value.targetCommit)
    ) {
      return false;
    } else if (
      value.relationship === 'divergent' &&
      (typeof published !== 'string' || !sha.test(published))
    ) {
      return false;
    }
  } else {
    return false;
  }

  return (
    typeof value.sourceCommit === 'string' &&
    sha.test(value.sourceCommit) &&
    value.sourceCommit ===
      (plan.kind === 'worktree-close' || plan.kind === 'workspace-close'
        ? plan.source.head
        : isRecord(archive)
          ? archive.committedHead
          : undefined) &&
    typeof value.targetCommit === 'string' &&
    sha.test(value.targetCommit) &&
    value.targetCommit === plan.target.head &&
    typeof value.mergeBaseCommit === 'string' &&
    sha.test(value.mergeBaseCommit) &&
    typeof value.sourceTree === 'string' &&
    sha.test(value.sourceTree) &&
    typeof value.targetTree === 'string' &&
    sha.test(value.targetTree) &&
    (value.relationship === 'already-integrated' ||
      value.relationship === 'fast-forward' ||
      value.relationship === 'divergent')
  );
}

function isIntegrationScratch(
  context: ResolvedProjectHome,
  operationId: string,
  value: unknown,
  stage: string,
): boolean {
  const scratchStage =
    stage === 'integration-scratch-initiated' ||
    stage === 'integration-scratch-candidate' ||
    stage === 'integration-scratch-conflict' ||
    ((stage === 'integration-publish-initiated' ||
      stage === 'archived-linked-awaiting-integration' ||
      stage === 'integration-verified' ||
      stage === 'binding-rebound' ||
      stage === 'disposal-initiated' ||
      stage === 'completed') &&
      isRecord(value));
  if (!scratchStage) {
    return value === undefined;
  }

  if (!isRecord(value)) {
    return false;
  }

  if (
    value.root !== join(context.project.stateRoot, 'engine', 'integration-scratch', operationId) ||
    typeof value.instanceId !== 'string' ||
    !CLOSE_UUID.test(value.instanceId)
  ) {
    return false;
  }

  const objectId = /^[a-f0-9]{40}(?:[a-f0-9]{24})?$/iu;
  if (stage === 'integration-scratch-initiated') {
    return (
      value.candidateCommit === undefined &&
      value.candidateTree === undefined &&
      value.conflictPaths === undefined &&
      value.conflictIndexHash === undefined
    );
  }

  if (
    stage === 'integration-scratch-candidate' ||
    stage === 'integration-publish-initiated' ||
    stage === 'integration-verified' ||
    stage === 'binding-rebound' ||
    stage === 'disposal-initiated' ||
    stage === 'completed'
  ) {
    return (
      typeof value.candidateCommit === 'string' &&
      objectId.test(value.candidateCommit) &&
      typeof value.candidateTree === 'string' &&
      objectId.test(value.candidateTree) &&
      value.conflictPaths === undefined &&
      value.conflictIndexHash === undefined
    );
  }

  if (
    stage !== 'integration-scratch-conflict' &&
    stage !== 'archived-linked-awaiting-integration'
  ) {
    return false;
  }

  if (
    value.candidateCommit !== undefined ||
    value.candidateTree !== undefined ||
    !Array.isArray(value.conflictPaths) ||
    value.conflictPaths.length === 0 ||
    typeof value.conflictIndexHash !== 'string' ||
    !SHA.test(value.conflictIndexHash)
  ) {
    return false;
  }

  const paths: readonly unknown[] = value.conflictPaths;

  return paths.every(
    (path, index) =>
      typeof path === 'string' &&
      path.length > 0 &&
      !path.includes('\0') &&
      (index === 0 || (typeof paths[index - 1] === 'string' && String(paths[index - 1]) < path)),
  );
}

function isWorkspace(value: unknown): boolean {
  return (
    isRecord(value) &&
    CLOSE_UUID.test(value.workspaceId as string) &&
    typeof value.root === 'string' &&
    typeof value.branch === 'string' &&
    /^[a-f0-9]{40}(?:[a-f0-9]{24})?$/iu.test(value.head as string) &&
    (value.instanceId === undefined || CLOSE_UUID.test(value.instanceId as string))
  );
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Old one-Spec journals stay unchanged; only workspace-level journals pin sets. */
function isCoherentOccupants(plan: Record<string, unknown>): boolean {
  if (plan.kind !== 'workspace-close') {
    return plan.workspaceId === undefined && plan.occupants === undefined;
  }

  if (
    !isRecord(plan.source) ||
    plan.workspaceId !== plan.source.workspaceId ||
    !CLOSE_UUID.test(String(plan.workspaceId)) ||
    !Array.isArray(plan.occupants) ||
    plan.occupants.length === 0 ||
    plan.occupants.length > MAX_MANAGED_WORKSPACE_SPECIFICATIONS
  ) {
    return false;
  }

  const occupants: readonly unknown[] = plan.occupants;
  if (
    !occupants.every((entry, index) => {
      if (
        !isRecord(entry) ||
        !CLOSE_UUID.test(String(entry.specId)) ||
        typeof entry.slug !== 'string' ||
        !isCanonicalSlug(entry.slug) ||
        (entry.location !== 'active' && entry.location !== 'archive') ||
        typeof entry.bindingGeneration !== 'number' ||
        !Number.isSafeInteger(entry.bindingGeneration)
      ) {
        return false;
      }

      const previous = index > 0 ? occupants[index - 1] : undefined;

      return !isRecord(previous) || String(previous.specId) < String(entry.specId);
    })
  ) {
    return false;
  }

  const first = occupants[0];

  return (
    isRecord(first) &&
    plan.specId === first.specId &&
    plan.slug === first.slug &&
    plan.location === first.location &&
    plan.bindingGeneration === first.bindingGeneration
  );
}

function isCanonicalSlug(value: string): boolean {
  try {
    return validateSpecificationSlug(value) === value;
  } catch {
    return false;
  }
}
