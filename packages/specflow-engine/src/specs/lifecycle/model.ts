import { createHash } from 'node:crypto';

import { validateOperationId } from '../create/journal';
import { isValidSpecificationId } from '../model';
import type { SpecificationExitBlocker, SpecificationExitGuard } from './exit-guard';
import type { RemoteFailure } from '../../version-control/remote/port';
import type { ClaimHolder } from '../durable';
import type { UncommittedAttempt } from '../uncommitted/attempts';
import type { CreationRefusal, MergeRefusal } from './closing/host';
import type { CloseCleanup, WorktreeFiles } from './cleanup/model';
import type { SetAsideBlocker } from '../../workflow/agent/work-snapshot/located';

export type CloseKind = 'worktree-close' | 'specification-close' | 'workspace-close';

export type CloseIntent =
  | {
      readonly kind: 'workspace-close';
      readonly operationId: string;
      readonly workspaceId: string;
    }
  | {
      readonly kind: 'worktree-close';
      readonly operationId: string;
      readonly specId: string;
      /** Person-initiated: finish after the content was already merged externally (#157). */
      readonly finishAfterExternalMerge?: boolean;
    }
  | {
      readonly kind: 'specification-close';
      readonly operationId: string;
      readonly specId: string;
      readonly integrateToTargetBranch: boolean;
      /**
       * Specification Close never supports finishing after an external merge (owner decision
       * 2026-11-20): its contract requires the canonical Specification to end up archived at the
       * destination, which this mode never proves (it skips merge/integration entirely). Only
       * Worktree Close's narrower contract — retire a worktree whose content already merged,
       * without claiming anything about the Specification's canonical state — may use it.
       */
      readonly finishAfterExternalMerge?: never;
    };

export type CloseStage =
  | 'reserved'
  | 'archive-initiated'
  | 'archive-commit-initiated'
  | 'archive-committed'
  | 'integration-preparation-initiated'
  | 'integration-scratch-initiated'
  | 'integration-scratch-candidate'
  | 'integration-scratch-conflict'
  | 'integration-publish-initiated'
  | 'integration-verified'
  | 'binding-rebound'
  | 'disposal-initiated'
  | 'completed'
  | 'archived-linked-awaiting-integration'
  | 'recovery-required'
  | CloseThroughRequestStage;

/**
 * The stages only a Close through a change request has ({@link CloseArchiveRequest}). It starts with
 * `reserved` and, once the local integration branch has the archive, ends like every Close that
 * removes a worktree: `binding-rebound`, `disposal-initiated`, `completed`.
 */
export type CloseThroughRequestStage =
  /** The archive commit is made; whether the remote has it is not known. */
  | 'archive-prepared'
  /** The remote has the commit; whether its change request exists is not known. */
  | 'request-initiated'
  | 'request-waiting'
  /** Whether the host merged it is not known. */
  | 'merge-initiated'
  /** The integration branch of the remote has the archive: the Specification is closed. */
  | 'merge-confirmed'
  /** Whether the local integration branch moved is not known. */
  | 'main-level-initiated'
  /** Whether the change request is closed without a merge is not known. */
  | 'cancel-initiated';

export type CloseOutcome =
  | 'integrated-and-removed'
  | 'archive-only-closed'
  | 'archived-linked-awaiting-integration'
  | 'archived-in-primary'
  | 'worktree-integrated-and-removed'
  /** Integrated; the worktree was left on disk and is no longer registered. */
  | 'integrated-worktree-kept'
  /** Git is off for the project: the Specification was archived in place, nothing committed or merged. */
  | 'archived-without-git';

/** The registered identity of a checkout, without any Git fact (a Close with Git off). */
export interface CloseCheckoutEvidence {
  readonly workspaceId: string;
  readonly root: string;
  readonly instanceId?: string;
}

export interface CloseWorkspaceEvidence extends CloseCheckoutEvidence {
  readonly branch: string;
  readonly head: string;
}

/** Pinned canonical occupants; a workspace-scoped Close never derives its set from one specId. */
export interface CloseOccupant {
  readonly specId: string;
  readonly slug: string;
  readonly location: 'active' | 'archive';
  readonly bindingGeneration: number;
}

interface ClosePlanIdentity {
  readonly operationId: string;
  /** Exclusive legacy close anchor; on workspace close the first snapshot occupant. */
  readonly specId: string;
  readonly fingerprint: string;
  readonly slug: string;
  readonly location: 'active' | 'archive';
  readonly registryRevision: number;
  readonly bindingGeneration?: number;
  readonly resources: readonly string[];
}

/** A Close the Engine performs with Git: archive commit, optional integration and disposal. */
export interface GitClosePlan extends ClosePlanIdentity {
  readonly kind: CloseKind;
  readonly gitOff?: never;
  readonly workspaceId?: string;
  readonly occupants?: readonly CloseOccupant[];
  readonly source: CloseWorkspaceEvidence;
  readonly target?: CloseWorkspaceEvidence;
  readonly targetBranch?: string;
  readonly integrateToTargetBranch?: boolean;
  /**
   * Finish after the content was already merged externally (#157), proved by content and without a
   * merge. A Worktree Close does it only when the person asks; a Workspace Close when the project
   * brings branches into the target through change requests, where nothing else is possible.
   */
  readonly finishAfterExternalMerge?: boolean;
  readonly configRevision?: string;
  /**
   * The Specification Close of a worktree whose archive goes into `targetBranch` through a change
   * request: it has no `target`, because it waits without the main folder. Absent: merged here.
   */
  readonly via?: 'pull-request';
}

/**
 * A Specification Close in a project with Git off (`git.enabled: false` or no `git:` block, owner
 * decision 2026-11-17): the Specification is archived in place in its checkout, with no commit, no
 * integration and no repository precondition. `configRevision` pins the policy that decided it.
 * `integrateToTargetBranch` is `false` for a linked checkout and absent in the primary.
 */
export interface GitOffClosePlan extends ClosePlanIdentity {
  readonly kind: 'specification-close';
  readonly gitOff: true;
  readonly workspaceId?: never;
  readonly occupants?: never;
  readonly source: CloseCheckoutEvidence;
  readonly target?: never;
  readonly targetBranch?: never;
  readonly integrateToTargetBranch?: false;
  readonly finishAfterExternalMerge?: never;
  readonly configRevision: string;
  readonly via?: never;
}

export type ClosePlan = GitClosePlan | GitOffClosePlan;

/** Durable proof pinned before any subsequent Git publication attempt. */
export interface CloseIntegrationPreparation {
  readonly sourceCommit: string;
  readonly targetCommit: string;
  readonly mergeBaseCommit: string;
  readonly sourceTree: string;
  readonly targetTree: string;
  readonly relationship: 'already-integrated' | 'fast-forward' | 'divergent';
  /** Absent before verified publication, immutable once present. */
  readonly publishedCommit?: string;
}

/** Persisted before creating the detached integration checkout. */
export interface CloseIntegrationScratch {
  /** Deterministically derived below the ignored Project Home state root. */
  readonly root: string;
  /** An immutable marker binds this physical checkout incarnation to the operation. */
  readonly instanceId: string;
  /** Only after a complete two-parent, exact-tree candidate proof. */
  readonly candidateCommit?: string;
  readonly candidateTree?: string;
  /** Known unmerged index evidence, never treated as successful integration. */
  readonly conflictPaths?: readonly string[];
  readonly conflictIndexHash?: string;
}

export interface CloseArchiveInventory {
  readonly relativePath: string;
  readonly sha256: string;
}

/** The move of `specs/active/<slug>` to `specs/archive/<slug>`, pinned before it is made. */
export interface CloseArchiveMove {
  readonly sourcePath: string;
  readonly destinationPath: string;
  readonly files: readonly CloseArchiveInventory[];
  readonly archivedManifestSha256: string;
}

export interface CloseArchiveEvidence extends CloseArchiveMove {
  readonly sourceCommit: string;
  readonly committedHead?: string;
  readonly committedTree?: string;
}

/** What a Close through a change request waits for, or why it does not go on by itself. */
export type CloseStandingKind =
  /** The remote of the project cannot be read, for `reason`. */
  | 'not-fetched'
  /** The archive is not on the remote: `reason` says who refused it. */
  | 'push-refused'
  /** The host did not open the change request, for `reason`. */
  | 'request-refused'
  | 'ci-running'
  /** For minutes a result of the checks is missing, and nothing is known to run. */
  | 'ci-silent'
  | 'ci-failed'
  /** The host does not say how the checks stand, and without that nothing is merged. */
  | 'ci-unknown'
  | 'review'
  /** The host merges it only once some other rule of the repository is met. */
  | 'host-rules'
  /** The host has no API SpecFlow knows: somebody merges it there. */
  | 'merge-by-hand'
  /** Everything looked right, and the host refused it for `reason`. */
  | 'merge-refused'
  | 'host-silent'
  | 'signed-out'
  /** The host does not let this account read the repository, or it is not at this address. */
  | 'no-access'
  /** Git could not tell what the change request holds. */
  | 'git-failed'
  /** The integration branch got another version of the Specification, active or archived. */
  | 'specification-changed-in-main'
  /** The change request holds more than the archive. */
  | 'other-changes'
  /** Somebody pointed the change request at another branch. */
  | 'other-base'
  | 'request-closed'
  /** The host calls the change request merged, and the integration branch does not have it. */
  | 'merge-not-in-main'
  /** The worktree has a new commit, or other files of the Specification than the archived ones. */
  | 'files-changed'
  | 'not-allowed'
  /** Closed: only the main folder does not have the archive yet, for `reason`. */
  | 'main-not-level';

export interface CloseStanding {
  readonly kind: CloseStandingKind;
  /** Since when. */
  readonly at: string;
  /** The host is not asked again before. */
  readonly retryAt?: string;
  /** Looks in a row without an answer, counted to three; `kind` is still the last known one. */
  readonly failedLooks?: number;
  readonly reason?: CloseStandingReason;
  /** With `main-not-level`: the first files in the way, and how many files or own commits there are. */
  readonly paths?: readonly string[];
  readonly count?: number;
  /** With `push-refused`: what the hook or the remote printed, bounded and without credentials. */
  readonly detail?: string;
}

export type CloseStandingReason =
  /** `not-fetched`. */
  | 'auth'
  | 'no-remote'
  | 'no-integration-branch'
  /** `push-refused`; the last one: Git would push to another repository than it fetches from. */
  | 'pre-push-hook'
  | 'remote'
  | 'other-repository'
  /** `request-refused` and `merge-refused`. */
  | CreationRefusal
  | MergeRefusal
  /** `merge-refused`: it was asked for, and nothing at the host says that it runs or happened. */
  | 'not-confirmed'
  | LevelStop;

/** `main-not-level`: the obstacles of `levelMain`, and what else keeps the archive out of the main folder. */
export type LevelStop =
  | 'not-fetched'
  | 'not-on-remote'
  | 'main-folder-elsewhere'
  | 'busy'
  | 'unfinished-operation'
  | 'dirty'
  | 'host-silent'
  | 'own-commits'
  | 'ignored-file-in-the-way'
  | 'changed-meanwhile'
  | 'git-failed'
  /** The integration branch does not have the archive any more. */
  | 'archive-missing'
  /** The main folder has a Specification that cannot be read, this one or another. */
  | 'specification-unreadable'
  /** The Specification is not registered in the worktree any more as it was when the Close started. */
  | 'binding-changed';

/**
 * The change request of the branch itself into the integration branch that was still open at the start,
 * although all of its work is there. The closing closes it once the archive is merged.
 */
export interface CloseBranchRequest {
  readonly number: number;
  readonly url: string;
  /** The commit of the remote branch that was compared: with another one it is left open. */
  readonly headCommit: string;
  /**
   * Absent until it is settled. `closed`: it is not open any more, whoever did it. `new-commits`: left
   * open, they came after the comparison. `not-closed`: not known to be closed, for any other reason;
   * the answer to a close that was sent can be lost.
   */
  readonly outcome?: 'closed' | 'new-commits' | 'not-closed';
}

/**
 * The archive of a Close with `via: 'pull-request'` on its way into the integration branch. Which part
 * is there follows from the stage; what is written before an outside call is there from that stage on.
 */
export interface CloseArchiveRequest {
  /** Also the time of the archive commit, so that making it again gives the same commit. */
  readonly startedAt: string;
  /** The person who closes: it goes on in the background only with their rights. */
  readonly startedBy: string;
  /** The integration branch of the remote at the start: an archive in it is of an earlier Close. */
  readonly since: string;
  /** What `specs/archive/<slug>` gets, recorded once and never computed again. */
  readonly archiveTree: string;
  /** The files of the worktree it was made from. */
  readonly activeFiles: readonly CloseArchiveInventory[];
  /** The branch of the change request. It is on the remote only. */
  readonly branch: string;
  readonly branchRequest?: CloseBranchRequest;
  /** The archive commit made last, and the commit of the integration branch it stands on. */
  readonly prepared?: { readonly commit: string; readonly base: string };
  /** The head of `branch` last known to be right: a commit SpecFlow pushed, or one it accepted. */
  readonly pushed?: string;
  /** Absent also on a host without an API. */
  readonly changeRequest?: { readonly number: number; readonly url: string };
  /** `merge-initiated` only: the merge that was asked for, bound to one commit. */
  readonly merge?: { readonly headCommit: string; readonly startedAt: string };
  /** The last merge that was asked for and did not happen: the same commit waits before the next one. */
  readonly refusedMerge?: {
    readonly headCommit: string;
    readonly at: string;
    readonly reason: MergeRefusal | 'not-confirmed';
  };
  /**
   * `request-waiting` and the merge that follows: since when the host says `ci` of the checks of
   * `pushed`, and nothing is known to run. Another commit starts without it.
   */
  readonly quiet?: { readonly ci: 'not-started' | 'waiting'; readonly since: string };
  /** The commit with which the integration branch of the remote got the archive. */
  readonly merged?: { readonly commit: string; readonly at: string };
  /** `main-level-initiated` only: the move of the local branch in the main folder, `workspaceId`. */
  readonly level?: { readonly from: string; readonly to: string; readonly workspaceId: string };
  /** `cancel-initiated` only: when the host first said that the change request is closed. */
  readonly closedAt?: string;
  /** Written only when it changes: a reader needs no host. */
  readonly standing?: CloseStanding;
}

export interface CloseJournal {
  readonly version: 1;
  readonly projectId: string;
  readonly gitInstanceId: string;
  readonly stage: CloseStage;
  readonly plan: ClosePlan;
  /** Registry CAS revision after verified handover. */
  readonly reboundRevision?: number;
  readonly archive?: CloseArchiveEvidence;
  /** A Close with Git off only ({@link GitOffClosePlan}): the archive move, no commit evidence. */
  readonly archiveMove?: CloseArchiveMove;
  readonly integration?: CloseIntegrationPreparation;
  readonly scratch?: CloseIntegrationScratch;
  /** Exactly with `plan.via`. */
  readonly request?: CloseArchiveRequest;
  readonly outcome?: CloseOutcome;
  readonly reason?: string;
  /** Only a Close that removes a linked worktree. */
  readonly cleanup?: CloseCleanup;
  /**
   * Specification Close with Git: the agents' secured work the owner confirmed (ADR 0037), each
   * ref with the sha it held, verified equal to the current work at admission. Exactly these are
   * deleted once the Close succeeds, also when its recovery completes it; never what exists then.
   */
  readonly securedWork?: readonly ConfirmedWorkRef[];
}

/** One ref of secured work with the value it held when confirmed. */
export interface ConfirmedWorkRef {
  readonly ref: string;
  readonly sha: string;
}

/**
 * Intent fingerprint is independent of git defaults and mutable filesystem state. Worktree Close is
 * the only kind that varies on `finishAfterExternalMerge` (owner decision 2026-11-20); an absent
 * value is canonicalized to `false` before hashing, so omitting it and requesting it explicitly
 * `false` are always the same intent (and the same fingerprint). Specification Close never carries
 * the field at all, so it is never part of its fingerprint.
 */
export function fingerprintCloseIntent(input: CloseIntent): string {
  validateOperationId(input.operationId);
  const canonical =
    input.kind === 'worktree-close'
      ? { ...input, finishAfterExternalMerge: input.finishAfterExternalMerge === true }
      : input;

  return createHash('sha256').update(JSON.stringify(canonical), 'utf8').digest('hex');
}

export function normalizeCloseIntent(input: CloseIntent): CloseIntent {
  validateOperationId(input.operationId);
  if (input.kind === 'workspace-close') {
    if (!isValidSpecificationId(input.workspaceId)) {
      throw new CloseOperationError('CLOSE_INVALID', 'Invalid workspace identity.');
    }

    return {
      kind: 'workspace-close',
      operationId: input.operationId,
      workspaceId: input.workspaceId,
    };
  }

  if (!isValidSpecificationId(input.specId)) {
    throw new CloseOperationError('CLOSE_INVALID', 'Invalid Specification identity.');
  }

  if (
    input.kind === 'worktree-close' &&
    (input.finishAfterExternalMerge === undefined ||
      typeof input.finishAfterExternalMerge === 'boolean')
  ) {
    return {
      kind: 'worktree-close',
      operationId: input.operationId,
      specId: input.specId,
      finishAfterExternalMerge: input.finishAfterExternalMerge === true,
    };
  }

  if (input.kind === 'specification-close' && typeof input.integrateToTargetBranch === 'boolean') {
    return {
      kind: 'specification-close',
      operationId: input.operationId,
      specId: input.specId,
      integrateToTargetBranch: input.integrateToTargetBranch,
    };
  }

  throw new CloseOperationError('CLOSE_INVALID', 'Invalid lifecycle operation kind or options.');
}

/**
 * Whether the Close has done what it is for: the Specification is closed, or bound to the checkout
 * its branch was merged into. What {@link isFollowUpPending} names may still be pending.
 */
export function isCloseEffective(stage: CloseStage): boolean {
  return (
    stage === 'completed' ||
    stage === 'archived-linked-awaiting-integration' ||
    isFollowUpPending(stage)
  );
}

/** Whether an effective Close still has work of its own to do, and so holds the old worktree. */
export function isFollowUpPending(stage: CloseStage): boolean {
  return isLevelPending(stage) || isCleanupPending(stage);
}

/**
 * The Specification is closed on the remote, and the local integration branch does not have it yet:
 * it is still bound to its worktree, whose files must stay as they were archived.
 */
export function isLevelPending(stage: CloseStage): boolean {
  return stage === 'merge-confirmed' || stage === 'main-level-initiated';
}

export function isCleanupPending(stage: CloseStage): boolean {
  return stage === 'binding-rebound' || stage === 'disposal-initiated';
}

/** Derived resource identities must agree with persisted intent, not a forged list. */
export function resourcesForClosePlan(plan: ClosePlan, projectId: string): readonly string[] {
  // Without Git there is no branch to hold: the Specification and its checkout only.
  if (plan.gitOff) {
    return ['checkout:' + plan.source.workspaceId, 'spec:' + plan.specId].sort();
  }

  const integrate =
    plan.kind === 'worktree-close' ||
    plan.kind === 'workspace-close' ||
    plan.integrateToTargetBranch === true;
  const values = [
    ...(plan.kind === 'workspace-close'
      ? (plan.occupants ?? []).map((occupant) => 'spec:' + occupant.specId)
      : ['spec:' + plan.specId]),
    'checkout:' + plan.source.workspaceId,
    'ref:refs/heads/' + plan.source.branch.toLowerCase(),
    ...(plan.target && plan.target.workspaceId !== plan.source.workspaceId
      ? [
          'checkout:' + plan.target.workspaceId,
          'ref:refs/heads/' + plan.target.branch.toLowerCase(),
        ]
      : []),
    // A Close through a change request can wait for days, and nobody may wait with it.
    ...(plan.source.instanceId && integrate && plan.via === undefined
      ? ['git-worktree-admin:' + projectId]
      : []),
  ];

  return [...new Set(values)].sort();
}

export type CloseOperationErrorCode =
  | 'CLOSE_INVALID'
  | 'CLOSE_CONFLICT'
  /** The Specification has an unfinished Close, or a closed worktree that is still to be removed. */
  | 'CLOSE_OPERATION_PENDING'
  | 'CLOSE_UNAVAILABLE'
  | 'CLOSE_PREFLIGHT'
  /** The workflow of the Specification is not finished (D07); `blockers` lists what holds it. */
  | 'CLOSE_BLOCKED'
  | 'CLOSE_SHARED_WORKTREE'
  /**
   * The agents' secured work of the Specification (ADR 0037) cannot be read, so a Close preview
   * cannot name what the Close would delete: refused before anything is written.
   */
  | 'CLOSE_SECURED_WORK_UNREADABLE'
  /**
   * The secured work is no longer exactly what the Close preview named (the snapshot commits the
   * Close was sent with): refused before anything is written; preview again.
   */
  | 'CLOSE_SECURED_WORK_CHANGED'
  /**
   * The Specification has set-aside work (ADR 0037), or a `set-aside` ref that cannot be read: a
   * Close never deletes it, so it is refused before anything is written until the owner restores
   * or drops it; `setAside` names it.
   */
  | 'CLOSE_SET_ASIDE_WORK'
  /**
   * The Close could not delete the secured work it recorded (a recorded ref at another sha, or Git
   * refused the deletion): the Close stays in progress, not completed; run it again.
   */
  | 'CLOSE_SECURED_WORK_DELETION_FAILED'
  /** Finish after external merge (#157): the destination does not yet have the proven content. */
  | 'CLOSE_EXTERNAL_MERGE_MISMATCH'
  /**
   * `finishAfterExternalMerge: true` requested for Specification Close (owner decision 2026-11-20):
   * refused unconditionally, before any Git inspection or mutation. Only Worktree Close supports this
   * mode; Specification Close's contract requires the canonical Specification to end up archived at
   * the destination, which this mode never proves (it skips merge/integration entirely).
   */
  | 'CLOSE_EXTERNAL_MERGE_UNSUPPORTED'
  | 'CLOSE_RECOVERY_REQUIRED'
  /** The merge of the archive was asked for: a Close through a change request cannot be cancelled. */
  | 'CLOSE_ALREADY_MERGING'
  /**
   * The worktree has files the owner has to decide about, or the decision was made for another list:
   * refused before anything is written; `worktree` has the current list.
   */
  | 'CLOSE_FILES_NEED_DECISION'
  | 'CLOSE_JOURNAL_CORRUPT';

/**
 * A repository precondition of a Close the owner can fix in the repository (`CLOSE_PREFLIGHT`):
 * - `uncommitted-changes`: the checkout has staged, modified or untracked files (`paths`, at most
 *   {@link REPOSITORY_PATHS_NAMED}, the Specification's own first; `count` is the total and
 *   `specificationCount` how many of them are the Specification's) that a Close does not take along;
 * - `integration-target-missing`: the project uses Git but configures no
 *   `git.integrationTargetBranch`; it names the local branches that could receive the Close
 *   ({@link IntegrationBranchCandidates}), none chosen (with Git off a Close archives in place and
 *   has no repository precondition);
 * - `integration-target-branch`: the primary checkout is on `branch`, not on `expectedBranch`;
 * - `git-operation-in-progress`: a merge, rebase, cherry-pick or revert is unfinished;
 * - `branch-detached`: the checkout is not on a local branch;
 * - `other-specification-changes`: the branch would bring changes of another Specification to the
 *   target (a path the target already has with the same content does not count);
 * - `project-config-changed`: the branch would bring a changed `.nevo/config.yaml` to the target;
 * - `merge-conflict`: the branch does not merge cleanly into the target, or the target changed files
 *   of the closing Specification that the branch does not have;
 * - `ignored-file-in-the-way`: the merge would overwrite files in the checkout of the target that Git
 *   ignores or was told not to compare. Only the merge itself finds them, never the preview;
 * - `specification-folder`: the Specification folder cannot be archived as it is;
 * - `several-merge-bases`: the branch and the target were merged into each other, and the branch needs
 *   the current target before it can be merged;
 * - `target-behind-upstream`: the last fetched `upstream` has changes that are on the branch and not on
 *   the local target `branch`: all of the branch, or what a Close must not bring;
 * - `already-merged`: Worktree Close only, the target already has the changes of the branch but not
 *   its commits (`finishAfterExternalMerge` closes it);
 * - `merged-through-request`: Worktree and Workspace Close only, always alone: the project brings
 *   branches into the target through change requests, so the branch is merged there and not here.
 * `paths` holds at most {@link REPOSITORY_PATHS_NAMED} of `count`. `checkout` names which checkout:
 * the Specification's own or the one it is integrated into.
 */
export type CloseRepositoryBlocker =
  | {
      readonly kind: 'uncommitted-changes';
      readonly checkout: CloseCheckoutRole;
      /** The registered workspace of that checkout, where the owner commits the files. */
      readonly workspaceId: string;
      readonly paths: readonly UncommittedPath[];
      readonly count: number;
      readonly specificationCount: number;
      /**
       * Agent attempts whose commit failed, with their dirty paths (retry the attempt commit); those
       * paths are not in `paths` or the counts.
       */
      readonly attempts?: readonly UncommittedAttempt[];
    }
  | ({
      readonly kind: 'integration-target-missing';
      /**
       * The Specification's checkout: `linked` merges its branch into the integration branch,
       * `primary` archives directly on it in the main folder (nothing to merge).
       */
      readonly sourceCheckout: 'primary' | 'linked';
    } & IntegrationBranchCandidates)
  | {
      readonly kind: 'integration-target-branch';
      readonly expectedBranch: string;
      readonly branch: string;
    }
  | { readonly kind: 'git-operation-in-progress'; readonly checkout: CloseCheckoutRole }
  | { readonly kind: 'branch-detached'; readonly checkout: CloseCheckoutRole }
  | {
      readonly kind: 'other-specification-changes' | 'merge-conflict' | 'ignored-file-in-the-way';
      readonly paths: readonly string[];
      readonly count: number;
    }
  | { readonly kind: 'project-config-changed' }
  | {
      readonly kind: 'specification-folder';
      readonly reason: SpecificationFolderProblem;
      /** Checkout-relative: the file, or the folder for `archive-exists` and `too-many-files`. */
      readonly path: string;
    }
  | {
      readonly kind: 'target-behind-upstream';
      readonly branch: string;
      readonly upstream: string;
    }
  | { readonly kind: 'several-merge-bases' }
  | { readonly kind: 'already-merged' }
  | { readonly kind: 'merged-through-request' };

/** Why a Specification folder cannot be archived. */
export type SpecificationFolderProblem =
  'archive-exists' | 'ignored-files' | 'special-file' | 'too-many-files' | 'file-too-large';

export type CloseCheckoutRole = 'specification' | 'integration-target';

/**
 * One uncommitted path of an `uncommitted-changes` blocker, checkout-relative. `specification`: below
 * the Specification's own directory (`specs/active/<slug>/`: its documents, manifest, Tasks and
 * `.execution`); `other`: anywhere else in the checkout (another Specification, project files).
 */
export interface UncommittedPath {
  readonly path: string;
  readonly scope: 'specification' | 'other';
}

/**
 * Why a local branch is offered as the integration branch, in this order:
 * - `remote-default`: the default branch of a remote, read from the local `refs/remotes/<remote>/HEAD`
 *   (never fetched);
 * - `started-from`: the branch the Specification's linked workspace was created from (recorded at
 *   Create; the workspace may hold other Specifications too);
 * - `primary-checkout`: the branch checked out in the primary checkout (the main folder).
 */
export type IntegrationBranchFact = 'remote-default' | 'started-from' | 'primary-checkout';

/**
 * A local branch with its facts (at least one, each once, in {@link IntegrationBranchFact} order).
 * `remote` is present exactly with the `remote-default` fact: the remote whose default branch it is
 * (`origin` first).
 */
export type IntegrationBranchCandidate =
  | {
      readonly branch: string;
      readonly facts: readonly IntegrationBranchFact[];
      readonly remote: string;
    }
  | {
      readonly branch: string;
      readonly facts: readonly Exclude<IntegrationBranchFact, 'remote-default'>[];
      readonly remote?: never;
    };

/**
 * The local branches a missing `git.integrationTargetBranch` can be set to. Facts only: nothing is
 * preselected and no name (`main` included) is assumed.
 */
export interface IntegrationBranchCandidates {
  /** Ordered by their first fact, at most {@link INTEGRATION_CANDIDATES_NAMED}; may be empty. */
  readonly candidates: readonly IntegrationBranchCandidate[];
  /**
   * The remaining local branches by name, without the candidates, the Specification's own linked
   * branch and branches `git.worktrees.branchPattern` names; at most
   * {@link OTHER_BRANCHES_NAMED} of `otherBranchCount`.
   */
  readonly otherBranches: readonly string[];
  readonly otherBranchCount: number;
}

/** How many candidates an `integration-target-missing` blocker names. */
export const INTEGRATION_CANDIDATES_NAMED = 50;

/** How many other local branches an `integration-target-missing` blocker names. */
export const OTHER_BRANCHES_NAMED = 200;

/** How many unclean paths a repository blocker names. */
export const REPOSITORY_PATHS_NAMED = 10;

/**
 * Why a Close through a change request does not start: the branch is not proved to be in the integration
 * branch of the remote. Each reason is one thing to do; nothing was changed.
 */
export type NotIntegratedReason =
  /** The project wants a change request and has no remote SpecFlow can use. */
  | 'no-remote'
  | 'not-fetched'
  /** The remote does not have the integration branch. */
  | 'no-integration-branch'
  | 'signed-out'
  /** The account may not read the repository, or the remote's address is not the one of today. */
  | 'no-access'
  | 'host-silent'
  /** `changeRequest` is open and has all code of the branch: it has to be merged. */
  | 'request-open'
  /** The branch has work that is not on the remote. */
  | 'push-first'
  /** Nothing can be pushed now, for the reason of `blocker`. */
  | 'push-blocked'
  | 'pull-first'
  | 'update-first'
  | 'agent-working'
  | 'request-missing'
  /**
   * The branch is on the remote, and somebody has to merge it at a host SpecFlow cannot read. Merged
   * already, it needs an update of the branch, which then shows it.
   */
  | 'merge-by-hand'
  /** Whether everything is merged cannot be told; it can after an update of the branch. */
  | 'unknown'
  /** It was merged and taken back there. An update of the branch asks what becomes of that work. */
  | 'taken-back'
  /** Only `paths` in the folder of the Specifications are missing, which SpecFlow proposes to nobody. */
  | 'records-missing'
  /** The integration branch got another version of the Specification; an update brings it here. */
  | 'specification-changed-in-main'
  /** The integration branch has an archive of it with other content. */
  | 'other-archive-in-main';

export interface NotIntegrated {
  readonly reason: NotIntegratedReason;
  /** The integration branch. */
  readonly branch: string;
  readonly changeRequest?: { readonly number: number; readonly url: string };
  /** With `not-fetched`. */
  readonly failure?: RemoteFailure['kind'];
  /** Of an answer of the host that did not come: it is not asked again before. */
  readonly retryAt?: string;
  /** With `push-blocked`. */
  readonly blocker?: {
    readonly kind: string;
    readonly summary: string;
    readonly remedy: string;
  };
  /** With `records-missing`: the first ones, and how many there are. */
  readonly paths?: readonly string[];
  readonly count?: number;
}

/** The Close goes on once the checkout of `branch` is clean and on `commit`. */
export interface UnfinishedMerge {
  readonly branch: string;
  readonly commit: string;
  /** `branch` has the commit and later ones: they are lost when it is moved back without a copy. */
  readonly laterCommits?: true;
}

export class CloseOperationError extends Error {
  readonly code: CloseOperationErrorCode;
  /** `CLOSE_BLOCKED`: the grouped blockers of the Specification exit gate; empty otherwise. */
  readonly blockers: readonly SpecificationExitBlocker[];
  /**
   * `CLOSE_PREFLIGHT` of a dirty checkout, or `CLOSE_EXTERNAL_MERGE_MISMATCH`: the paths that are
   * not clean, or not yet content-equivalent in the destination; empty otherwise.
   */
  readonly paths: readonly string[];
  /** Present only for `CLOSE_FILES_NEED_DECISION`. */
  readonly worktree?: WorktreeFiles;
  /** `CLOSE_PREFLIGHT`: the repository preconditions the owner can fix; empty otherwise. */
  readonly repository: readonly CloseRepositoryBlocker[];
  /** `CLOSE_SET_ASIDE_WORK`: the set-aside work that blocks the Close; empty otherwise. */
  readonly setAside: readonly SetAsideBlocker[];
  /** The unfinished operation that holds what the Close needs. */
  readonly heldBy?: ClaimHolder;
  /** `CLOSE_RECOVERY_REQUIRED`: the merge whose effect is not proven. */
  readonly unfinishedMerge?: UnfinishedMerge;
  /** `CLOSE_PREFLIGHT` of a Close through a change request that has nothing else in the way. */
  readonly notIntegrated?: NotIntegrated;
  /** `message` is written for the person who closes; without it, it is a diagnostic. */
  readonly explained: boolean;

  constructor(
    code: CloseOperationErrorCode,
    message: string,
    details: {
      readonly blockers?: readonly SpecificationExitBlocker[];
      readonly paths?: readonly string[];
      readonly worktree?: WorktreeFiles;
      readonly repository?: readonly CloseRepositoryBlocker[];
      readonly setAside?: readonly SetAsideBlocker[];
      readonly heldBy?: ClaimHolder;
      readonly unfinishedMerge?: UnfinishedMerge;
      readonly notIntegrated?: NotIntegrated;
      readonly explained?: boolean;
    } = {},
  ) {
    super(message);
    this.name = 'CloseOperationError';
    this.code = code;
    this.blockers = details.blockers ?? [];
    this.paths = details.paths ?? [];
    this.repository = details.repository ?? [];
    this.setAside = details.setAside ?? [];
    this.explained =
      details.explained === true ||
      this.repository.length > 0 ||
      details.notIntegrated !== undefined;
    if (details.heldBy) {
      this.heldBy = details.heldBy;
    }

    if (details.unfinishedMerge) {
      this.unfinishedMerge = details.unfinishedMerge;
    }

    if (details.notIntegrated) {
      this.notIntegrated = details.notIntegrated;
    }

    if (details.worktree) {
      this.worktree = details.worktree;
    }
  }
}

/** A refusal whose message is written for the person who closes. */
export function explainedRefusal(
  code: CloseOperationErrorCode,
  message: string,
): CloseOperationError {
  return new CloseOperationError(code, message, { explained: true });
}

/**
 * Refuse `finishAfterExternalMerge: true` for Specification Close with
 * `CLOSE_EXTERNAL_MERGE_UNSUPPORTED` (owner decision 2026-11-20), before any Git inspection or
 * mutation: do not rely on the type system alone, since an HTTP body or another untyped caller can
 * still carry the field. Specification Close's contract requires the canonical Specification to end
 * up archived at the destination; this mode skips merge/integration entirely, so the destination
 * would never receive it. Only Worktree Close, whose contract makes no claim about the
 * Specification's canonical state, may finish this way. Every admission point (preview, reservation
 * replay, the business operation) calls this so the refusal is identical regardless of entry point.
 */
export function assertNoExternalMergeForSpecificationClose(request: {
  readonly kind: string;
  readonly finishAfterExternalMerge?: boolean;
}): void {
  if (request.kind === 'specification-close' && request.finishAfterExternalMerge === true) {
    throw new CloseOperationError(
      'CLOSE_EXTERNAL_MERGE_UNSUPPORTED',
      'finishAfterExternalMerge is supported only for a Worktree Close.',
    );
  }
}

/** Refuse with `CLOSE_BLOCKED` while the Specification exit gate reports blockers. */
export async function assertSpecificationExit(
  guard: SpecificationExitGuard,
  specId: string,
): Promise<void> {
  const blockers = await guard(specId);
  if (blockers.length > 0) {
    throw new CloseOperationError(
      'CLOSE_BLOCKED',
      'The Specification workflow is not finished: ' +
        blockers.map((blocker) => blocker.kind).join(', ') +
        '.',
      { blockers },
    );
  }
}
