import type { HoldOperation, UncommittedHoldDetails } from '@nevo/specflow-contracts/documents';
import type {
  CloseCleanup,
  CloseMerge,
  CloseRefusalBlocker,
  CloseRefusalReason,
  CloseResult,
  NotIntegrated,
  PendingClose,
  RepositoryBlocker,
  SpecificationClosing,
} from '@nevo/specflow-contracts/specs';
import type { CloseOperation } from '../api';
import { workflowRefusalKey, type WorkflowRefusal } from '../refusal';
import { isRemovingWorktree } from './close/pendingState';

/**
 * The one outcome the Close dialog presents (never two at once; "ready" never while a check is
 * pending, failed or blocking, or after a refusal):
 * - `blocked`: what holds the Close (workflow, running Sessions, repository preconditions); the
 *   repository ones are checked again on request. Also an update of the branch that is not finished
 *   (`branchUpdate`), which goes on in Repository;
 * - `agent-working`: an agent works in a checkout the Close needs. `onlyWorktree`: it is the worktree
 *   the Close removes, the one whose occupancy the Runtime tells; `archived`: the Close got as far as
 *   the archive;
 * - `checking`: the preview runs the repository checks (also after "Check again"), or
 *   (`documents`) waits for saved documents that are still being committed and is read again
 *   ({@link waitsForDocumentCommits}); nothing can be confirmed;
 * - `held`: files SpecFlow wrote and did not commit hold the Close (`DOCUMENT_COMMITS_PENDING`,
 *   `commit-uncommitted`, from the preview or the Close): an explained blocking state with its
 *   owners and how to resolve it, checked again on request, never a failed check;
 * - `cannot-start`: the check failed: the preview refused for a reason that is not a blocker list,
 *   or could not be read;
 * - `not-closed`: the Close itself was refused for a reason that is not a blocker list;
 * - `closed`: the Close is done, its worktree included;
 * - `cleanup-pending`: the Close is done and its worktree is still on disk (a success, never an
 *   error): why, and the way on;
 * - `not-merged`: the Specification is archived and its branch is not merged; what refused the merge
 *   when the answer says it: the `repository` blockers, else the reason;
 * - `unfinished`: the Close stopped on its way and is continued;
 * - `not-integrated`: the project merges its branches through pull requests, and this one is not
 *   merged: why, and the next action of the screen;
 * - `going-on`: the archive is on its way through a pull request, and SpecFlow goes on by itself. With
 *   `closing.closedAt` the Specification is closed already;
 * - `closing`: the confirmed Close runs: the planned facts stay on screen, read-only, or with a pull
 *   request the parts of the Close, at the first one;
 * - `ready`: the preview planned the Close and what it merges; the confirm sends it. The files of the
 *   worktree may have changed since they were shown (`filesChanged`).
 *
 * An answer that was lost, a merge that is not proven, and a Close that waits for an earlier one are read from what the Runtime
 * recorded ({@link readsRecordedClose}); only when that fails too is the outcome unknown.
 */
export type CloseDialogOutcome =
  | {
      readonly kind: 'blocked';
      readonly blockers: readonly CloseRefusalBlocker[];
      readonly repository: readonly RepositoryBlocker[];
      readonly branchUpdate?: true;
    }
  | {
      readonly kind: 'agent-working';
      /** Those the person may open; empty when none is known. */
      readonly sessionIds: readonly string[];
      readonly onlyWorktree: boolean;
      readonly archived?: true;
    }
  | { readonly kind: 'checking'; readonly waitingFor?: 'documents' }
  | {
      readonly kind: 'held';
      /** How to resolve it, by the ledger facts. */
      readonly reasonKey: CloseRefusalKey;
      /** Whose files hold the Close, to list under the reason; absent without the facts. */
      readonly uncommitted?: UncommittedHoldDetails;
      /** Agent work among other owners: the sentence for those owners, shown in their groups. */
      readonly ownersReasonKey?: CloseRefusalKey;
    }
  | {
      readonly kind: 'cannot-start' | 'not-closed';
      readonly reasonKey: CloseRefusalKey;
      /** Failed document commits: the operations that hold the checkout, each led to its fix. */
      readonly operations?: readonly HoldOperation[];
      /** How many operations hold the checkout; more than `operations` names: "and N more". */
      readonly operationCount?: number;
    }
  | { readonly kind: 'closed' }
  | {
      readonly kind: 'cleanup-pending';
      readonly operation: CloseOperation;
      readonly cleanup: CloseCleanup;
    }
  | {
      readonly kind: 'not-merged';
      /** The target has the branch all the same: only the worktree is left, for a new Close. */
      readonly merged?: true;
      readonly repository: readonly RepositoryBlocker[];
      readonly reasonKey?: CloseRefusalKey;
    }
  | { readonly kind: 'unfinished'; readonly operation: CloseOperation }
  | { readonly kind: 'not-integrated'; readonly refusal: NotIntegrated }
  | {
      readonly kind: 'going-on';
      readonly closing: SpecificationClosing;
      /** Nothing of it is left to do; its `step` stays the last one. */
      readonly isOver?: true;
    }
  | { readonly kind: 'closing'; readonly merge: CloseMerge }
  | { readonly kind: 'ready'; readonly merge: CloseMerge; readonly filesChanged: boolean };

export interface CloseDialogFacts {
  /** The workflow blockers of the projection; the preview is not read while there are any. */
  readonly workflowBlockers?: readonly CloseRefusalBlocker[];
  /** The running Sessions read beside the workflow blockers. */
  readonly occupancyBlockers?: readonly CloseRefusalBlocker[];
  /** `pending` also while the preview is read again after "Check again". */
  readonly preview:
    | { readonly status: 'pending' }
    | {
        readonly status: 'error';
        readonly refusal: WorkflowRefusal;
        /** The preview was read again for document commits as often as it is, without a change. */
        readonly documentRechecksExhausted?: boolean;
      }
    | { readonly status: 'success'; readonly merge: CloseMerge };
  readonly close:
    | { readonly status: 'idle' | 'pending' }
    | { readonly status: 'error'; readonly refusal: WorkflowRefusal }
    | { readonly status: 'success'; readonly result: CloseOperation };
  /** The answer to the last request to continue the Close; it replaces every earlier one. */
  readonly continued?: CloseOperation;
  /** What the Runtime recorded, read while {@link readsRecordedClose}. */
  readonly recorded?:
    | { readonly status: 'pending' | 'error' }
    | { readonly status: 'success'; readonly operation?: CloseOperation };
}

/**
 * The refusal is a lost answer, a Close that stopped around its merge, or points at an earlier Close:
 * the recorded Close tells the rest.
 */
export function readsRecordedClose(refusal: WorkflowRefusal | undefined): boolean {
  return (
    refusal?.outcomeUnknown === true ||
    refusal?.unfinishedMerge !== undefined ||
    refusal?.closeReason === 'operation-pending'
  );
}

/** The files the Close would remove are not the ones that were shown: the new list replaces them. */
const changedFiles = (refusal: WorkflowRefusal | undefined) =>
  refusal?.code === 'CLOSE_FILES_NEED_DECISION' && refusal.worktree !== undefined;

/** As many as a `merge-conflict` blocker names. */
const CONFLICT_PATHS_SHOWN = 10;

function settledAs(operation: CloseOperation, isContinued = false): CloseDialogOutcome {
  if (operation.status === 'completed') {
    return { kind: 'closed' };
  }

  if (operation.status === 'cancelled') {
    return { kind: 'not-closed', reasonKey: 'workflowExecution.close.refusal.nothingClosed' };
  }

  const isWaiting =
    operation.status === 'in-progress' ||
    operation.status === 'main-pending' ||
    (isRemovingWorktree(operation) && !isContinued);
  if (isWaiting && 'closing' in operation && operation.closing) {
    return { kind: 'going-on', closing: operation.closing };
  }

  if (operation.status === 'cleanup-pending' && operation.cleanup) {
    return { kind: 'cleanup-pending', operation, cleanup: operation.cleanup };
  }

  if (operation.kind === 'workspace-close' || operation.reason !== 'archived-not-merged') {
    return { kind: 'unfinished', operation };
  }

  return operation.refusal?.reason === 'agent-working'
    ? { ...agentWorking(operation.refusal.code, []), archived: true }
    : {
        kind: 'not-merged',
        ...(operation.mergeState === 'done' ? { merged: true as const } : {}),
        ...mergeRefusedBy(operation),
      };
}

/**
 * A Close that goes on by itself, as the screen read it since. `wasRead`: that read had it before, so
 * without it now it is over: closed, or given up.
 */
export function followed(
  outcome: CloseDialogOutcome,
  read: {
    readonly closing: SpecificationClosing | undefined;
    readonly closedAt: string | undefined;
    readonly wasRead: boolean;
  },
): CloseDialogOutcome {
  if (outcome.kind !== 'going-on') {
    return outcome;
  }

  if (read.closing?.operationId === outcome.closing.operationId) {
    return { kind: 'going-on', closing: read.closing };
  }

  if (read.closedAt !== undefined) {
    return over({ ...outcome.closing, closedAt: read.closedAt });
  }

  return read.wasRead
    ? { kind: 'not-closed', reasonKey: 'workflowExecution.close.refusal.nothingClosed' }
    : outcome;
}

/** A closing with nothing left to do, without what stopped it before. */
const over = ({
  standing: _standing,
  cleanup: _cleanup,
  failedAt: _failedAt,
  ...closing
}: SpecificationClosing): CloseDialogOutcome => ({ kind: 'going-on', closing, isOver: true });

/** Whether what the Runtime recorded tells more than the dialog knows: {@link withRecorded}. */
export const readsPendingClose = (outcome: CloseDialogOutcome): boolean =>
  outcome.kind === 'unfinished' || stoppedAtWorktree(outcome) !== undefined;

/** The closing whose worktree is still on disk, also as only the screen says it. */
function stoppedAtWorktree(outcome: CloseDialogOutcome): SpecificationClosing | undefined {
  switch (outcome.kind) {
    case 'going-on':
      return outcome.closing.cleanup === undefined ? undefined : outcome.closing;
    case 'cleanup-pending':
      return 'closing' in outcome.operation ? outcome.operation.closing : undefined;
    default:
      return undefined;
  }
}

/**
 * The same with what `close/pending` says now, which the page of the archived Specification shows too.
 * SpecFlow tries again to remove a worktree that a program used, so that can also be over.
 * `isContinued`: a request of this dialog removes it.
 */
export function withRecorded(
  outcome: CloseDialogOutcome,
  recorded: PendingClose | undefined,
  { isContinued }: { readonly isContinued: boolean },
): CloseDialogOutcome {
  const operation = recorded?.operation;
  if (outcome.kind === 'unfinished') {
    return operation?.operationId === outcome.operation.operationId
      ? { ...outcome, operation }
      : outcome;
  }

  const closing = stoppedAtWorktree(outcome);
  if (closing === undefined || recorded === undefined || isRemovedHere(outcome, isContinued)) {
    return outcome;
  }

  if (operation === undefined) {
    return over(closing);
  }

  // What was read before the closing got this far tells nothing.
  return operation.operationId === closing.operationId && operation.status === 'cleanup-pending'
    ? settledAs(operation, isContinued)
    : outcome;
}

/** Only an answer lists the files, and the person decides about them or waits for that. */
const isRemovedHere = (outcome: CloseDialogOutcome, isContinued: boolean): boolean =>
  outcome.kind === 'cleanup-pending' && (isContinued || outcome.cleanup.files !== undefined);

/** `CLOSE_BLOCKED` is about the worktree the Close removes, `CLOSE_CONFLICT` about any checkout. */
const agentWorking = (code: string | undefined, blockers: readonly CloseRefusalBlocker[]) => ({
  kind: 'agent-working' as const,
  sessionIds: blockers.flatMap(({ subjectIds }) => subjectIds),
  onlyWorktree: code === 'CLOSE_BLOCKED',
});

function mergeRefusedBy({ refusal, conflictPaths = [] }: CloseResult): {
  readonly repository: readonly RepositoryBlocker[];
  readonly reasonKey?: CloseRefusalKey;
} {
  if (refusal?.repository?.length) {
    return { repository: refusal.repository };
  }

  if (conflictPaths.length > 0) {
    return {
      repository: [
        {
          kind: 'merge-conflict',
          paths: conflictPaths.slice(0, CONFLICT_PATHS_SHOWN),
          count: conflictPaths.length,
        },
      ],
    };
  }

  return {
    repository: [],
    ...(refusal
      ? { reasonKey: closeRefusalKey({ code: refusal.code, closeReason: refusal.reason }) }
      : {}),
  };
}

/** What the recorded Close says when an answer is missing; undefined when it says nothing. */
function recordedAs(
  refusal: WorkflowRefusal,
  recorded: CloseDialogFacts['recorded'],
): CloseDialogOutcome | undefined {
  if (recorded?.status !== 'success') {
    return recorded?.status === 'error' ? undefined : { kind: 'checking' };
  }

  if (recorded.operation) {
    return settledAs(recorded.operation);
  }

  return refusal.outcomeUnknown
    ? { kind: 'not-closed', reasonKey: 'workflowExecution.close.refusal.nothingClosed' }
    : undefined;
}

function blockedBy(refusal: WorkflowRefusal | undefined): CloseDialogOutcome | undefined {
  if (!refusal) {
    return undefined;
  }

  if (refusal.heldBy === 'branch-update') {
    return { kind: 'blocked', blockers: [], repository: [], branchUpdate: true };
  }

  const { blockers: named } = refusal;
  if (
    refusal.closeReason === 'agent-working' ||
    (named.length > 0 && named.every(({ kind }) => kind === 'session-turn-running'))
  ) {
    return agentWorking(refusal.code, named);
  }

  if (refusal.notIntegrated) {
    return { kind: 'not-integrated', refusal: refusal.notIntegrated };
  }

  const blockers = refusal.code === 'CLOSE_BLOCKED' ? named : [];
  if (blockers.length === 0 && refusal.repository.length === 0) {
    return undefined;
  }

  return { kind: 'blocked', blockers, repository: refusal.repository };
}

export function closeDialogOutcome(facts: CloseDialogFacts): CloseDialogOutcome {
  const closeRefusal = facts.close.status === 'error' ? facts.close.refusal : undefined;
  const previewRefusal = facts.preview.status === 'error' ? facts.preview.refusal : undefined;
  // What was closed stays closed, whatever the archived Specification's workflow answers now.
  const settled =
    facts.continued ?? (facts.close.status === 'success' ? facts.close.result : undefined);
  if (settled) {
    return settledAs(settled);
  }

  const unanswered = [closeRefusal, previewRefusal].find(readsRecordedClose);
  const recorded = unanswered ? recordedAs(unanswered, facts.recorded) : undefined;
  if (recorded) {
    return recorded;
  }

  if (facts.workflowBlockers) {
    return {
      kind: 'blocked',
      blockers: [...facts.workflowBlockers, ...(facts.occupancyBlockers ?? [])],
      repository: [],
    };
  }

  const blocked = blockedBy(closeRefusal) ?? blockedBy(previewRefusal);
  if (blocked) {
    return blocked;
  }

  const held = heldBy(closeRefusal) ?? heldBy(previewRefusal);
  if (held) {
    return held;
  }

  const filesChanged = changedFiles(closeRefusal);
  if (closeRefusal && !filesChanged) {
    return refused('not-closed', closeRefusal);
  }

  if (
    previewRefusal &&
    waitsForDocumentCommits(previewRefusal) &&
    !(facts.preview.status === 'error' && facts.preview.documentRechecksExhausted)
  ) {
    return { kind: 'checking', waitingFor: 'documents' };
  }

  if (previewRefusal) {
    return refused('cannot-start', previewRefusal);
  }

  if (facts.preview.status !== 'success') {
    return { kind: 'checking' };
  }

  return facts.close.status === 'pending'
    ? { kind: 'closing', merge: facts.preview.merge }
    : { kind: 'ready', merge: facts.preview.merge, filesChanged };
}

function refused(
  kind: 'cannot-start' | 'not-closed',
  refusal: WorkflowRefusal,
): CloseDialogOutcome {
  const reasonKey = closeRefusalKey(refusal);
  const operations =
    reasonKey === 'workflowExecution.close.refusal.documentsFailed' ? refusal.holdOperations : [];

  return {
    kind,
    reasonKey,
    ...(operations !== undefined && operations.length > 0
      ? {
          operations,
          ...(refusal.holdOperationCount !== undefined
            ? { operationCount: refusal.holdOperationCount }
            : {}),
        }
      : {}),
  };
}

/**
 * A preview refused only because saved documents are still queued for their automatic commit: the
 * queue settles by itself, so the dialog reads the preview again instead of showing a blocker.
 * Manual-mode (`commit-uncommitted`) and failed commits are blockers the owner resolves.
 */
export function waitsForDocumentCommits(refusal: WorkflowRefusal): boolean {
  return refusal.code === 'DOCUMENT_COMMITS_PENDING' && refusal.documentCause === 'commit-pending';
}

/**
 * How the preview is read again while it waits for document commits: every `intervalMs`, at most
 * `attempts` times (about 30 s). A commit that never settles (a crashed write keeps its journal
 * pending) then shows as a refusal with a way to check again, never as an endless wait.
 */
export interface DocumentCommitRecheck {
  readonly intervalMs: number;
  readonly attempts: number;
}

export const DOCUMENT_COMMIT_RECHECK: DocumentCommitRecheck = { intervalMs: 1500, attempts: 20 };

export type CloseRefusalKey =
  | ReturnType<typeof workflowRefusalKey>
  | `workflowExecution.close.refusal.${
      | 'preflight'
      | 'sharedWorktree'
      | 'securedWorkUnreadable'
      | 'securedWorkChanged'
      | 'setAsideWork'
      | 'conflict'
      | 'unavailable'
      | 'recovery'
      | 'gitConfig'
      | 'git'
      | 'documentsPending'
      | 'documentsUncommitted'
      | 'workflowStateUncommitted'
      | 'workflowStateUncommittedStep'
      | 'uncommittedAbandoned'
      | 'uncommittedGit'
      | 'agentCommitFailed'
      | 'agentAndOthers'
      | 'documentsFailed'
      | 'commitBlocked'
      | 'engine'
      | 'agentWorking'
      | 'heldByOperation'
      | 'operationPending'
      | 'otherClosePending'
      | 'forbidden'
      | 'filesNeedDecision'
      | 'notMerged'
      | 'nothingClosed'
      | 'alreadyMerging'
      | 'unknown'}`;

/** What to say by what the person can do, for a code without a sentence of its own. */
const BY_REASON: Record<CloseRefusalReason, CloseRefusalKey> = {
  repository: 'workflowExecution.close.refusal.preflight',
  workflow: 'workflowExecution.refusal.exitBlocked',
  'agent-working': 'workflowExecution.close.refusal.agentWorking',
  'changed-meanwhile': 'workflowExecution.close.refusal.conflict',
  'held-by-operation': 'workflowExecution.close.refusal.heldByOperation',
  'operation-pending': 'workflowExecution.close.refusal.operationPending',
  'shared-worktree': 'workflowExecution.close.refusal.sharedWorktree',
  'files-need-decision': 'workflowExecution.close.refusal.filesNeedDecision',
  'set-aside-work': 'workflowExecution.close.refusal.setAsideWork',
  'documents-pending': 'workflowExecution.close.refusal.documentsPending',
  'not-merged': 'workflowExecution.close.refusal.notMerged',
  'not-applicable': 'workflowExecution.close.refusal.unknown',
  'git-unavailable': 'workflowExecution.close.refusal.git',
  unavailable: 'workflowExecution.close.refusal.unavailable',
  recovery: 'workflowExecution.close.refusal.recovery',
};

/**
 * Why the Engine's uncommitted files hold the Close, from the facts the refusal carries: an abandoned
 * commit, the workflow state (Tasks, step progress) of another specification that only its next step
 * finish commits, or saved documents (also the answer when the facts are missing).
 */
function uncommittedKey(hold: UncommittedHoldDetails | undefined): CloseRefusalKey {
  // Only agent work whose commit failed: Retry commit is the way forward, not Git.
  if (hold?.owners.length === 0 && hold.unreadable === 0 && (hold.attempts?.length ?? 0) > 0) {
    return 'workflowExecution.close.refusal.agentCommitFailed';
  }

  // Agent work and other files together: one summary; each group below says its own way forward.
  if (hold && hold.owners.length > 0 && (hold.attempts?.length ?? 0) > 0) {
    return 'workflowExecution.close.refusal.agentAndOthers';
  }

  // Facts SpecFlow cannot act on (definitions, unreadable records, mixed causes, none at all): Git.
  const specifications = hold?.owners.flatMap((owner) =>
    owner.kind === 'specification' ? [owner] : [],
  );
  if (
    hold === undefined ||
    specifications === undefined ||
    hold.unreadable > 0 ||
    specifications.length === 0 ||
    specifications.length !== hold.owners.length ||
    hold.reasons.length !== 1
  ) {
    return 'workflowExecution.close.refusal.uncommittedGit';
  }

  if (hold.reasons[0] === 'abandoned') {
    return 'workflowExecution.close.refusal.uncommittedAbandoned';
  }

  if (specifications.every((owner) => owner.documents === 0)) {
    // The step finish commits them only when a step is in progress.
    return specifications.every((owner) => owner.stepInProgress === true)
      ? 'workflowExecution.close.refusal.workflowStateUncommittedStep'
      : 'workflowExecution.close.refusal.workflowStateUncommitted';
  }

  return 'workflowExecution.close.refusal.documentsUncommitted';
}

/**
 * Files SpecFlow wrote and did not commit hold the Close (`commit-uncommitted`): the reason, with
 * the uncommitted files when the ledger names them. Not a hold when the answer was lost.
 */
function heldBy(refusal: WorkflowRefusal | undefined): CloseDialogOutcome | undefined {
  if (
    refusal?.code !== 'DOCUMENT_COMMITS_PENDING' ||
    refusal.documentCause !== 'commit-uncommitted' ||
    refusal.outcomeUnknown
  ) {
    return undefined;
  }

  const reasonKey = closeRefusalKey(refusal);
  const hold = refusal.uncommittedHold;
  if (!hold) {
    return { kind: 'held', reasonKey };
  }

  // With agent work among them, the other owners keep their own lead inside their groups.
  const mixed = hold.owners.length > 0 && (hold.attempts?.length ?? 0) > 0;

  return {
    kind: 'held',
    reasonKey,
    uncommitted: hold,
    ...(mixed ? { ownersReasonKey: uncommittedKey({ ...hold, attempts: [] }) } : {}),
  };
}

const NO_FACTS: WorkflowRefusal = {
  gates: [],
  blockers: [],
  repository: [],
  draftConflicts: [],
  openTasks: [],
  undecidedTasks: [],
  outcomeUnknown: false,
};

/**
 * The one sentence that explains a refused Close preview or Close by its stable code; a refusal the
 * workflow vocabulary does not know is never "the workflow did not change".
 */
export function closeRefusalKey(facts: Partial<WorkflowRefusal>): CloseRefusalKey {
  const refusal = { ...NO_FACTS, ...facts };
  if (refusal.outcomeUnknown) {
    return workflowRefusalKey(refusal);
  }

  if (refusal.forbidden) {
    return 'workflowExecution.close.refusal.forbidden';
  }

  switch (refusal.code) {
    case 'CLOSE_BLOCKED':
      return refusal.closeReason === 'agent-working'
        ? 'workflowExecution.close.refusal.agentWorking'
        : workflowRefusalKey(refusal);
    case 'CLOSE_PREFLIGHT':
    case 'CLOSE_INVALID':
      return 'workflowExecution.close.refusal.preflight';
    case 'CLOSE_SHARED_WORKTREE':
      return 'workflowExecution.close.refusal.sharedWorktree';
    case 'CLOSE_SECURED_WORK_UNREADABLE':
      return 'workflowExecution.close.refusal.securedWorkUnreadable';
    case 'CLOSE_SECURED_WORK_CHANGED':
      return 'workflowExecution.close.refusal.securedWorkChanged';
    case 'CLOSE_SET_ASIDE_WORK':
      return 'workflowExecution.close.refusal.setAsideWork';
    // Also an operation or an agent that uses the checkout, which its reason tells.
    case 'CLOSE_CONFLICT':
      // An earlier Close of the same Specification is `CLOSE_OPERATION_PENDING`.
      return refusal.heldBy === 'close'
        ? 'workflowExecution.close.refusal.otherClosePending'
        : BY_REASON[refusal.closeReason ?? 'changed-meanwhile'];
    case 'CLOSE_ALREADY_MERGING':
      return 'workflowExecution.close.refusal.alreadyMerging';
    case 'REGISTRY_CONFLICT':
    case 'SPEC_CONFLICT':
      return 'workflowExecution.close.refusal.conflict';
    case 'CLOSE_UNAVAILABLE':
    case 'SPEC_NOT_FOUND':
    case 'SPEC_SOURCE_INVALID':
      return 'workflowExecution.close.refusal.unavailable';
    case 'CLOSE_RECOVERY_REQUIRED':
    case 'CLOSE_JOURNAL_CORRUPT':
    case 'REGISTRY_RECOVERY_REQUIRED':
      return 'workflowExecution.close.refusal.recovery';
    case 'GIT_POLICY_INVALID':
    case 'GIT_BASE_CONFIG_MISSING':
      return 'workflowExecution.close.refusal.gitConfig';
    case 'GIT_DISABLED':
    case 'GIT_UNAVAILABLE':
    case 'NOT_GIT_REPOSITORY':
    case 'GIT_OPERATION_FAILED':
    case 'GIT_OPERATION_UNCERTAIN':
      return 'workflowExecution.close.refusal.git';
    case 'DOCUMENT_COMMITS_PENDING':
      return refusal.documentCause === 'commit-uncommitted'
        ? uncommittedKey(refusal.uncommittedHold)
        : refusal.documentCause === 'commit-failed'
          ? 'workflowExecution.close.refusal.documentsFailed'
          : 'workflowExecution.close.refusal.documentsPending';
    case 'BRANCH_PROTECTED':
    case 'COMMIT_BLOCKED':
    case 'COMMIT_FAILED':
      return 'workflowExecution.close.refusal.commitBlocked';
    case 'ENGINE_UNAVAILABLE':
      return 'workflowExecution.close.refusal.engine';
    default: {
      const key = workflowRefusalKey(refusal);

      return key !== 'workflowExecution.refusal.generic'
        ? key
        : refusal.closeReason
          ? BY_REASON[refusal.closeReason]
          : 'workflowExecution.close.refusal.unknown';
    }
  }
}
