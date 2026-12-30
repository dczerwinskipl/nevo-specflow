import { basename } from 'node:path';

import { isCleanupPending, isLevelPending } from '../lifecycle';
import type {
  CloseJournal,
  CloseMergeFacts,
  CloseMergeState,
  CloseOutcome,
  ClosePlan,
  CloseKind,
  PendingCleanup,
  WorktreeFiles,
} from '../lifecycle';
import {
  branchRequestOf,
  projectClosing,
  type PublicBranchRequest,
  type PublicClosing,
} from './closing';
import type { CloseRefusal } from './refusal';
import type {
  SecuredWorkSummary,
  SetAsideBlocker,
} from '../../workflow/agent/work-snapshot/located';

/**
 * `cleanup-pending`: merged and closed; only the removal of the worktree is still to be finished.
 * `main-pending`: closed through a change request; the local integration branch does not have the
 * archive yet. `cancelled`: only in the answer of the call that ended it, the record is gone.
 */
export type PublicCloseStatus =
  | 'completed'
  | 'cleanup-pending'
  | 'main-pending'
  | 'in-progress'
  | 'requires-resolution'
  | 'recovery-required'
  | 'cancelled';

export interface PublicCloseOperation {
  readonly operationId: string;
  readonly specId: string;
  readonly kind: Exclude<CloseKind, 'workspace-close'>;
  readonly status: PublicCloseStatus;
  /** With `requires-resolution`: a Worktree Close with a new operation ID merges the archive. */
  readonly reason?: 'archived-not-merged';
  /** Whether what it merges is on the target; absent when it merges nothing. */
  readonly mergeState?: CloseMergeState;
  readonly outcome?: CloseOutcome;
  /** With `cleanup-pending`. */
  readonly cleanup?: PendingCleanup;
  readonly conflictPaths?: string[];
  /** With `requires-resolution`, only in the answer of the call that was refused. */
  readonly refusal?: CloseRefusal;
  /** Of a Close through a change request until it is over. */
  readonly closing?: PublicClosing;
  /** What came of it once the Close is over; until then it is in `closing`. */
  readonly branchRequest?: PublicBranchRequest;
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
  /** The archive gets into the integration branch through a change request of its own. */
  readonly via?: 'pull-request';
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

/** What a journal does not tell by itself. */
export interface CloseProgress {
  readonly mergeState?: CloseMergeState | undefined;
  /** What the call itself found, else what its journal recorded. */
  readonly cleanup?: PendingCleanup | undefined;
}

/** Nonterminal uncertain-effects remain fenced, never reported as successful. */
function projectCloseJournalState(
  journal: CloseJournal,
  { mergeState, cleanup }: CloseProgress,
): Omit<PublicCloseOperation, 'operationId' | 'specId' | 'kind'> {
  const stage = journal.stage;
  const archivedNotMerged = stage === 'archived-linked-awaiting-integration';
  const status: PublicCloseStatus =
    stage === 'completed'
      ? 'completed'
      : isCleanupPending(stage)
        ? 'cleanup-pending'
        : isLevelPending(stage)
          ? 'main-pending'
          : archivedNotMerged || stage === 'integration-scratch-conflict'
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
    ...(archivedNotMerged ? { reason: 'archived-not-merged' as const } : {}),
    ...(mergeState !== undefined ? { mergeState } : {}),
    ...(journal.outcome !== undefined ? { outcome: journal.outcome } : {}),
    ...(status === 'cleanup-pending' ? { cleanup: cleanup ?? recordedCleanup(journal) } : {}),
    ...(status === 'requires-resolution' && journal.scratch?.conflictPaths
      ? { conflictPaths: [...journal.scratch.conflictPaths] }
      : {}),
  };
}

/** Without a recorded reason the call that removes the worktree still runs, or its process ended. */
function recordedCleanup({ plan, cleanup }: CloseJournal): PendingCleanup {
  return {
    ...(cleanup?.pending ?? { reason: 'interrupted' as const }),
    worktree: basename(plan.source.root),
  };
}

export function projectCloseOperation(
  journal: CloseJournal,
  progress: CloseProgress = {},
): PublicCloseOperation {
  if (journal.plan.kind === 'workspace-close') {
    throw new Error('Workspace Close must use the workspace-specific projection.');
  }

  const closing = projectClosing(journal);

  return {
    operationId: journal.plan.operationId,
    specId: journal.plan.specId,
    kind: journal.plan.kind,
    ...projectCloseJournalState(journal, progress),
    ...(closing ? { closing } : journal.request ? branchRequestOf(journal.request) : {}),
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
    ...(plan.via !== undefined ? { via: plan.via } : {}),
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
  /** It never goes through a change request. */
  readonly status: Exclude<PublicCloseStatus, 'main-pending' | 'cancelled'>;
  readonly mergeState?: CloseMergeState;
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
  progress: CloseProgress = {},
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

  const projected = projectCloseJournalState(journal, progress);
  const { status } = projected;
  if (status === 'main-pending' || status === 'cancelled') {
    throw new Error('Unexpected Workspace Close status.');
  }

  return {
    operationId: journal.plan.operationId,
    workspaceId: journal.plan.workspaceId,
    kind: 'workspace-close',
    status,
    ...(projected.mergeState ? { mergeState: projected.mergeState } : {}),
    ...(outcome !== undefined ? { outcome } : {}),
    ...(projected.cleanup ? { cleanup: projected.cleanup } : {}),
    ...(projected.conflictPaths ? { conflictPaths: projected.conflictPaths } : {}),
    occupantCount: journal.plan.occupants.length,
  };
}
