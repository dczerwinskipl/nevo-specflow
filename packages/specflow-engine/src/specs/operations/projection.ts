import { basename } from 'node:path';

import { CloseOperationError, isCleanupPending } from '../lifecycle';
import type {
  CloseJournal,
  CloseMergeFacts,
  CloseOutcome,
  CloseRepositoryBlocker,
  ClosePlan,
  CloseKind,
  PendingCleanup,
  WorktreeFiles,
} from '../lifecycle';
import type {
  SecuredWorkSummary,
  SetAsideBlocker,
} from '../../workflow/agent/work-snapshot/located';

/** `cleanup-pending`: merged and closed; only the removal of the worktree is still to be finished. */
export type PublicCloseStatus =
  'completed' | 'cleanup-pending' | 'in-progress' | 'requires-resolution' | 'recovery-required';

/** Why a Close stopped after its archive commit; `repository` as for a thrown refusal. */
export interface PublicCloseRefusal {
  readonly code: string;
  readonly message: string;
  readonly repository: readonly CloseRepositoryBlocker[];
}

export interface PublicCloseOperation {
  readonly operationId: string;
  readonly specId: string;
  readonly kind: Exclude<CloseKind, 'workspace-close'>;
  readonly status: PublicCloseStatus;
  readonly outcome?: CloseOutcome;
  /** With `cleanup-pending`. */
  readonly cleanup?: PendingCleanup;
  readonly conflictPaths?: string[];
  /** With `requires-resolution`, only in the answer of the call that was refused. */
  readonly refusal?: PublicCloseRefusal;
  readonly scratchRetired?: true;
}

/** The checkout a Close plan was made for, from the immutable plan (not the live bindings). */
export interface PublicCloseSourceWorkspace {
  readonly workspaceId: string;
  /** Only a linked checkout can be removed by Close. */
  readonly kind: 'primary' | 'linked';
}

/** The admitted plan of a Specification or Worktree Close (also for a retry of a reserved one). */
export interface PublicClosePlan {
  readonly operationId: string;
  readonly specId: string;
  readonly kind: Exclude<CloseKind, 'workspace-close'>;
  readonly location: 'active' | 'archive';
  readonly integrationRequired: boolean;
  readonly sourceWorkspace: PublicCloseSourceWorkspace;
}

/** What the Close merges ({@link CloseMergeFacts}). */
export type PublicCloseMerge = CloseMergeFacts;

/**
 * A fresh, read-only Close preview: the plan and its merge facts, and for a Specification Close with
 * Git the agents' discarded work it deletes (ADR 0037; empty: none; Close deletes exactly these)
 * and the set-aside work that blocks it (absent: none; Close is refused while any exists).
 * `worktree`: the files of the worktree the Close removes (absent: it removes none).
 */
export interface PublicClosePreview extends PublicClosePlan {
  readonly merge: PublicCloseMerge;
  readonly securedWork?: readonly SecuredWorkSummary[];
  readonly setAsideWork?: readonly SetAsideBlocker[];
  readonly worktree?: WorktreeFiles;
}

/** A linked registration always records its instance; the primary never does. */
function sourceWorkspace(plan: ClosePlan): PublicCloseSourceWorkspace {
  return {
    workspaceId: plan.source.workspaceId,
    kind: plan.source.instanceId === undefined ? 'primary' : 'linked',
  };
}

/** Nonterminal uncertain-effects remain fenced, never reported as successful. */
function projectCloseJournalState(
  journal: CloseJournal,
  cleanup: PendingCleanup | undefined,
): Omit<PublicCloseOperation, 'operationId' | 'specId' | 'kind'> {
  const stage = journal.stage;
  const status: PublicCloseStatus =
    stage === 'completed'
      ? 'completed'
      : isCleanupPending(stage)
        ? 'cleanup-pending'
        : stage === 'archived-linked-awaiting-integration' ||
            stage === 'integration-scratch-conflict'
          ? 'requires-resolution'
          : stage === 'recovery-required' ||
              stage === 'archive-initiated' ||
              stage === 'archive-commit-initiated' ||
              stage === 'integration-scratch-initiated' ||
              stage === 'integration-publish-initiated'
            ? 'recovery-required'
            : 'in-progress';

  return {
    status,
    ...(journal.outcome !== undefined ? { outcome: journal.outcome } : {}),
    ...(status === 'cleanup-pending' ? { cleanup: cleanup ?? recordedCleanup(journal) } : {}),
    ...(status === 'requires-resolution' && journal.scratch?.conflictPaths
      ? { conflictPaths: [...journal.scratch.conflictPaths] }
      : {}),
    ...(journal.scratchRetired === true ? { scratchRetired: true as const } : {}),
  };
}

/** Without a recorded reason the call that removes the worktree still runs, or its process ended. */
function recordedCleanup({ plan, cleanup }: CloseJournal): PendingCleanup {
  return {
    ...(cleanup?.pending ?? { reason: 'interrupted' as const }),
    worktree: basename(plan.source.root),
  };
}

/** `cleanup`: what the call itself found, else what its journal recorded. */
export function projectCloseOperation(
  journal: CloseJournal,
  cleanup?: PendingCleanup,
): PublicCloseOperation {
  if (journal.plan.kind === 'workspace-close') {
    throw new Error('Workspace Close must use the workspace-specific projection.');
  }

  return {
    operationId: journal.plan.operationId,
    specId: journal.plan.specId,
    kind: journal.plan.kind,
    ...projectCloseJournalState(journal, cleanup),
  };
}

export function projectCloseRefusal(error: unknown): PublicCloseRefusal {
  const { code } = error as { readonly code?: unknown };

  return {
    code: typeof code === 'string' ? code : 'CLOSE_UNAVAILABLE',
    message: error instanceof Error ? error.message : String(error),
    repository: error instanceof CloseOperationError ? error.repository : [],
  };
}

export function projectClosePreview(plan: ClosePlan, merge: CloseMergeFacts): PublicClosePreview {
  return { ...projectClosePlan(plan), merge };
}

export function projectClosePlan(plan: ClosePlan): PublicClosePlan {
  if (plan.kind === 'workspace-close') {
    throw new Error('Workspace Close must use the workspace-specific preview.');
  }

  return {
    operationId: plan.operationId,
    specId: plan.specId,
    kind: plan.kind,
    location: plan.location,
    integrationRequired: plan.kind === 'worktree-close' || plan.integrateToTargetBranch === true,
    sourceWorkspace: sourceWorkspace(plan),
  };
}

/** Workspace-scoped transport DTO never exposes the legacy internal spec anchor. */
export interface PublicWorkspaceClosePreview {
  readonly operationId: string;
  readonly workspaceId: string;
  readonly kind: 'workspace-close';
  readonly sourceWorkspace: PublicCloseSourceWorkspace;
  readonly sourceBranch: string;
  readonly targetWorkspaceId: string;
  readonly targetBranch: string;
  readonly wholeBranchIntegration: true;
  readonly occupantCount: number;
  readonly occupants: {
    specId: string;
    slug: string;
    location: 'active' | 'archive';
  }[];
  readonly worktree?: WorktreeFiles;
}

type WorkspaceCloseOutcome = Extract<
  CloseOutcome,
  'worktree-integrated-and-removed' | 'integrated-worktree-kept'
>;

export interface PublicWorkspaceCloseOperation {
  readonly operationId: string;
  readonly workspaceId: string;
  readonly kind: 'workspace-close';
  readonly status: PublicCloseStatus;
  readonly outcome?: WorkspaceCloseOutcome;
  readonly cleanup?: PendingCleanup;
  readonly conflictPaths?: string[];
  readonly occupantCount: number;
}

export function projectWorkspaceClosePreview(plan: ClosePlan): PublicWorkspaceClosePreview {
  if (
    plan.kind !== 'workspace-close' ||
    !plan.workspaceId ||
    !plan.occupants ||
    !plan.target ||
    !plan.targetBranch
  ) {
    throw new Error('Expected complete workspace Close preview.');
  }

  return {
    operationId: plan.operationId,
    workspaceId: plan.workspaceId,
    kind: 'workspace-close',
    sourceWorkspace: sourceWorkspace(plan),
    sourceBranch: plan.source.branch,
    targetWorkspaceId: plan.target.workspaceId,
    targetBranch: plan.targetBranch,
    wholeBranchIntegration: true,
    occupantCount: plan.occupants.length,
    occupants: plan.occupants.map(({ specId, slug, location }) => ({ specId, slug, location })),
  };
}

export function projectWorkspaceCloseOperation(
  journal: CloseJournal,
  cleanup?: PendingCleanup,
): PublicWorkspaceCloseOperation {
  if (
    journal.plan.kind !== 'workspace-close' ||
    !journal.plan.workspaceId ||
    !journal.plan.occupants
  ) {
    throw new Error('Expected workspace Close journal.');
  }

  const { outcome } = journal;
  if (
    outcome !== undefined &&
    outcome !== 'worktree-integrated-and-removed' &&
    outcome !== 'integrated-worktree-kept'
  ) {
    throw new Error('Unexpected Workspace Close outcome.');
  }

  const projected = projectCloseJournalState(journal, cleanup);

  return {
    operationId: journal.plan.operationId,
    workspaceId: journal.plan.workspaceId,
    kind: 'workspace-close',
    status: projected.status,
    ...(outcome !== undefined ? { outcome } : {}),
    ...(projected.cleanup ? { cleanup: projected.cleanup } : {}),
    ...(projected.conflictPaths ? { conflictPaths: projected.conflictPaths } : {}),
    occupantCount: journal.plan.occupants.length,
  };
}
