import type {
  GitOperation,
  HoldOperation,
  UncommittedHoldDetails,
} from '@nevo/specflow-contracts/documents';
import type {
  CloseError,
  CloseRefusalBlocker,
  CloseRefusalReason,
  NotIntegrated,
  RepositoryBlocker,
  WorktreeFiles,
} from '@nevo/specflow-contracts/specs';
import { isHttpClientError } from '@nevo/http-client';
import type {
  AgentOption,
  GateStatus,
  OpenTask,
  UndecidedTask,
  WorkflowError,
} from '@nevo/specflow-contracts/workflow';
import { isApiError } from '../../../api';
import { apiErrorCode } from '../../../shared/http/apiErrorCode';
import { gitOperationKey } from '../../git/read-model';

type Details = NonNullable<WorkflowError['details']>;

/** Check outcome was answered: nothing proves yet whether the agent still works. */
export class OutcomeStillUnknown extends Error {
  constructor(cause: unknown) {
    super('The outcome of the agent is still unknown.', { cause });
    this.name = 'OutcomeStillUnknown';
  }
}

/**
 * A withdrawal was refused because the workflow does not read. Nothing was withdrawn, although the API
 * classes that code as an unknown outcome; `message` is the Engine's: what does not read, and what to do.
 */
export class AnswerNotWithdrawn extends Error {
  constructor(cause: unknown) {
    super(workflowRefusalOf(cause).detail ?? '', { cause });
    this.name = 'AnswerNotWithdrawn';
  }
}

/**
 * A refused workflow command as the UI renders it: the stable `code`, the gates or exit blockers the
 * refusal names, and whether the request may have been applied. The server `message` is shown only as
 * `detail`, where the code alone does not say what to do.
 */
export interface WorkflowRefusal {
  readonly code?: string;
  /** `WORKFLOW_GATE_UNSATISFIED`: the gates that held the start or the finish. */
  readonly gates: readonly GateStatus[];
  /** `WORKFLOW_EXIT_BLOCKED` (`details.blockers`) or `CLOSE_BLOCKED` (`blockers`). */
  readonly blockers: readonly CloseRefusalBlocker[];
  /** `CLOSE_PREFLIGHT`: the repository preconditions of a Close (`repository`). */
  readonly repository: readonly RepositoryBlocker[];
  /** `CLOSE_PREFLIGHT` of a Close through a pull request: why the branch is not proved to be merged. */
  readonly notIntegrated?: NotIntegrated;
  /** A refused Close: what the person can do about it (`reason`), whatever its code. */
  readonly closeReason?: CloseRefusalReason;
  /** `CLOSE_CONFLICT`: what uses the checkout or the branch the Close needs (`heldBy`). */
  readonly heldBy?: NonNullable<CloseError['heldBy']>['kind'];
  /** `CLOSE_RECOVERY_REQUIRED`: the merge that is not proven (`unfinishedMerge`). */
  readonly unfinishedMerge?: NonNullable<CloseError['unfinishedMerge']>;
  /** The person may not do this (403). */
  readonly forbidden?: true;
  /** `CLOSE_FILES_NEED_DECISION`: the files of the worktree as they are now (`worktree`). */
  readonly worktree?: WorktreeFiles;
  /** `DOCUMENT_COMMITS_PENDING`: why document commits hold the checkout (`details.cause`). */
  readonly documentCause?: string;
  /** `DOCUMENT_COMMITS_PENDING` (`commit-uncommitted`): whose files are uncommitted and why. */
  readonly uncommittedHold?: UncommittedHoldDetails;
  /**
   * `DOCUMENT_COMMITS_PENDING` (`commit-pending`, `commit-failed`): the operations that hold the
   * checkout (`details.operations`), of this or another Specification, or manual commits.
   */
  readonly holdOperations?: readonly HoldOperation[];
  /** `DOCUMENT_COMMITS_PENDING`: how many operations hold the checkout (`details.operationCount`). */
  readonly holdOperationCount?: number;
  /** A producing finish kept drafts that depend on drafts it cancels (`details.draftConflicts`). */
  readonly draftConflicts: NonNullable<Details['draftConflicts']>;
  /** `WORKFLOW_TASKS_OPEN`: the open Tasks the Specification's completion waits for. */
  readonly openTasks: readonly OpenTask[];
  /** `WORKFLOW_TASKS_UNDECIDED`: the Tasks the wait step it enters waits to be decided. */
  readonly undecidedTasks: readonly UndecidedTask[];
  /** `WORKFLOW_AGENT_UNAVAILABLE`: why an agent cannot do the step now (`details.agent`). */
  readonly agent?: AgentOption;
  /**
   * `WORKFLOW_DIRTY_BASELINE`: the changes SpecFlow cannot attribute; `WORKFLOW_OWNER_WORK_UNCOMMITTED`:
   * the owner's uncommitted work a hand to the agent would give away; `WORKFLOW_OWNER_STATE_UNCOMMITTED`:
   * workflow state the start does not commit (`details.attribution`).
   */
  readonly attribution?: NonNullable<Details['attribution']>;
  /** The unfinished Git operation of the checkout, when the refusal names it. */
  readonly gitOperation?: Partial<GitOperation>;
  /**
   * `WORKFLOW_COMMIT_REFUSED`: Git takes no commit now (another Git command, or HEAD on no branch, as
   * during a rebase). Whether an operation is unfinished only the Git state tells.
   */
  readonly commitBlocked?: true;
  /** `WORKFLOW_ATTEMPT_MISMATCH` of a withdrawal that came too late: how the result was decided. */
  readonly resultDecision?: 'confirm' | 'reject';
  /** The answer was lost: the request may have been applied. */
  readonly outcomeUnknown: boolean;
  /** Check outcome found no proof (`OutcomeStillUnknown`): nothing was lost, and it can be asked again. */
  readonly stillUnknown?: boolean;
  /** The withdrawal of an answer was refused because the workflow does not read (`AnswerNotWithdrawn`). */
  readonly notWithdrawn?: true;
  /** The server's actionable explanation when the refusal's code alone is generic (`WORKFLOW_INPUT_INVALID`). */
  readonly detail?: string;
}

function bodyOf(error: unknown): Record<string, unknown> | undefined {
  const source = isApiError(error) ? error.cause : error;
  if (!isHttpClientError(source) || typeof source.data !== 'object' || source.data === null) {
    return undefined;
  }

  return source.data as Record<string, unknown>;
}

function isHoldOperation(value: unknown): value is HoldOperation {
  if (typeof value !== 'object' || value === null) {
    return false;
  }

  const operation = value as Record<string, unknown>;

  return (
    typeof operation.operationId === 'string' &&
    (operation.kind === 'document-change' || operation.kind === 'manual-commit') &&
    (operation.specId === undefined || typeof operation.specId === 'string') &&
    (operation.title === undefined || typeof operation.title === 'string')
  );
}

/** `blockedBy` of a refused commit an unfinished Git operation can cause. */
const COMMIT_BLOCKERS: readonly unknown[] = ['git-busy', 'detached'];

/** The operation a refusal names: its own, or the one its agent option waits for. */
function namedOperation(details: Details | undefined): Partial<GitOperation> | undefined {
  const agent = details?.agent;

  return (
    details?.gitOperation ??
    (agent?.kind === 'unavailable' && agent.reason === 'git-operation-in-progress'
      ? (agent.gitOperation ?? {})
      : undefined)
  );
}

export function workflowRefusalOf(error: unknown): WorkflowRefusal {
  const body = bodyOf(error);
  const details = body?.details as Details | undefined;
  const documentDetails = body?.details as
    | {
        cause?: unknown;
        uncommitted?: UncommittedHoldDetails;
        operations?: unknown;
        operationCount?: unknown;
      }
    | undefined;
  const documentCause = documentDetails?.cause;
  const code = apiErrorCode(error);
  const gitOperation =
    namedOperation(details) ?? (code === 'WORKFLOW_GIT_OPERATION_IN_PROGRESS' ? {} : undefined);
  const closeBlockers = Array.isArray(body?.blockers)
    ? (body.blockers as readonly CloseRefusalBlocker[])
    : undefined;
  const close = body as Partial<CloseError> | undefined;
  const detail =
    typeof body?.message === 'string' && body.message.trim().length > 0
      ? body.message.trim()
      : undefined;

  return {
    code,
    gates: details?.gate?.gates ?? [],
    blockers: details?.blockers ?? closeBlockers ?? [],
    repository: Array.isArray(body?.repository)
      ? (body.repository as readonly RepositoryBlocker[])
      : [],
    ...(typeof close?.notIntegrated === 'object' ? { notIntegrated: close.notIntegrated } : {}),
    ...(typeof close?.reason === 'string' ? { closeReason: close.reason } : {}),
    ...(typeof close?.heldBy === 'object' ? { heldBy: close.heldBy.kind } : {}),
    ...(typeof close?.unfinishedMerge === 'object'
      ? { unfinishedMerge: close.unfinishedMerge }
      : {}),
    ...(isApiError(error) && error.kind === 'forbidden' ? { forbidden: true as const } : {}),
    ...(typeof close?.worktree === 'object' ? { worktree: close.worktree } : {}),
    ...(typeof documentCause === 'string' ? { documentCause } : {}),
    ...(typeof documentDetails?.uncommitted === 'object' && documentDetails.uncommitted !== null
      ? { uncommittedHold: documentDetails.uncommitted }
      : {}),
    ...(Array.isArray(documentDetails?.operations)
      ? { holdOperations: documentDetails.operations.filter(isHoldOperation) }
      : {}),
    ...(typeof documentDetails?.operationCount === 'number'
      ? { holdOperationCount: documentDetails.operationCount }
      : {}),
    ...(details?.agent ? { agent: details.agent } : {}),
    ...(details?.attribution ? { attribution: details.attribution } : {}),
    ...(gitOperation ? { gitOperation } : {}),
    ...(COMMIT_BLOCKERS.includes(details?.commit?.blockedBy) ? { commitBlocked: true } : {}),
    ...(details?.resultDecision ? { resultDecision: details.resultDecision } : {}),
    draftConflicts: details?.draftConflicts ?? [],
    openTasks: details?.openTasks ?? [],
    undecidedTasks: details?.undecidedTasks ?? [],
    outcomeUnknown: isApiError(error) && error.outcome === 'unknown',
    ...(error instanceof OutcomeStillUnknown ? { stillUnknown: true } : {}),
    ...(detail !== undefined ? { detail } : {}),
    ...(error instanceof AnswerNotWithdrawn
      ? { notWithdrawn: true, ...(error.message ? { detail: error.message } : {}) }
      : {}),
  };
}

/** The Tasks a refusal names, open or undecided (one code names one kind). */
export function refusedTasks(refusal: WorkflowRefusal) {
  return [...refusal.openTasks, ...refusal.undecidedTasks];
}

/**
 * The i18n key of the one sentence that explains a refused workflow command (`workflowExecution.refusal.*`).
 */
export function workflowRefusalKey(refusal: WorkflowRefusal) {
  if (refusal.stillUnknown) {
    return 'workflowExecution.refusal.outcomeStillUnknown';
  }

  if (refusal.notWithdrawn) {
    return 'workflowExecution.answer.notWithdrawn.unreadable';
  }

  if (refusal.outcomeUnknown) {
    return 'workflowExecution.refusal.outcomeUnknown';
  }

  if (refusal.gitOperation) {
    return gitOperationKey(refusal.gitOperation);
  }

  if (refusal.draftConflicts.length > 0) {
    return 'workflowExecution.refusal.draftConflict';
  }

  switch (refusal.code) {
    case 'WORKFLOW_DEFINITION_CHANGED':
      return 'workflowExecution.refusal.definitionChanged';
    case 'WORKFLOW_ATTEMPT_MISMATCH':
    case 'WORKFLOW_POSITION_INVALID':
    case 'WORKFLOW_STATE_CONFLICT':
      return 'workflowExecution.refusal.stateChanged';
    case 'WORKFLOW_CONFIRMATION_CHANGED':
      return 'workflowExecution.refusal.confirmationChanged';
    case 'WORKFLOW_ANSWER_SAVED':
      return 'workflowExecution.refusal.answerSaved';
    case 'WORKFLOW_ATTEMPT_COMMIT_REQUIRED':
      return 'workflowExecution.refusal.attemptCommitRequired';
    case 'WORKFLOW_SUSPENSION_HELD':
      return 'workflowExecution.refusal.suspensionHeld';
    case 'WORKFLOW_SUSPENDED_WORK_CHANGED':
      return 'workflowExecution.refusal.suspendedWorkChanged';
    // The agent's work (ADR 0037): Git cannot secure it exactly, Restore would need a merge, or
    // the secured work is gone (restored or dropped meanwhile).
    case 'WORKFLOW_WORK_UNSUPPORTED':
      return 'workflowExecution.refusal.workUnsupported';
    case 'WORKFLOW_WORK_RESTORE_REFUSED':
      return 'workflowExecution.refusal.workRestoreRefused';
    case 'WORKFLOW_WORK_NOT_FOUND':
      return 'workflowExecution.refusal.workNotFound';
    case 'WORKFLOW_AGENT_UNAVAILABLE':
    case 'WORKFLOW_BASELINE_CHANGED':
    case 'WORKFLOW_OWNER_WORK_UNCOMMITTED':
    case 'WORKFLOW_OWNER_STATE_UNCOMMITTED':
      return 'workflowExecution.refusal.agentUnavailable';
    case 'WORKFLOW_GATE_UNSATISFIED':
      return 'workflowExecution.refusal.gateUnsatisfied';
    case 'WORKFLOW_TASKS_OPEN':
      return 'workflowExecution.refusal.tasksOpen';
    case 'WORKFLOW_TASKS_UNDECIDED':
      return 'workflowExecution.refusal.tasksUndecided';
    case 'WORKFLOW_NOTES_OPEN':
      return 'workflowExecution.refusal.notesOpen';
    case 'WORKFLOW_TASK_TYPE_NOT_ALLOWED':
      return 'workflowExecution.refusal.typeNotAllowed';
    case 'WORKFLOW_DEFINITION_MISSING':
      return 'workflowExecution.refusal.definitionMissing';
    case 'WORKFLOW_TASK_CONTEXT_UNRESOLVED':
      return 'workflowExecution.refusal.contextUnresolved';
    case 'WORKFLOW_DEPENDENCY_UNSATISFIED':
    case 'WORKFLOW_TASK_BLOCKED':
      return 'workflowExecution.refusal.taskBlocked';
    case 'WORKFLOW_INPUT_INVALID':
      return 'workflowExecution.refusal.inputInvalid';
    case 'WORKFLOW_RETURN_NOT_ALLOWED':
      return 'workflowExecution.refusal.returnNotAllowed';
    case 'WORKFLOW_SPECIFICATION_ENDED':
      return 'workflowExecution.refusal.specificationEnded';
    case 'WORKFLOW_EXIT_BLOCKED':
    case 'CLOSE_BLOCKED':
      return 'workflowExecution.refusal.exitBlocked';
    case 'WORKFLOW_TASK_BUSY':
    case 'WORKFLOW_SPECIFICATION_BUSY':
    case 'CONTROL_LOCK_BUSY':
      return 'workflowExecution.refusal.busy';
    // A stopped Runtime's lock nothing proves released: only an operator's recovery helps.
    case 'CONTROL_LOCK_RECOVERY_REQUIRED':
    case 'CONTROL_LOCK_CORRUPT':
      return 'workflowExecution.refusal.lockRecovery';
    case 'PROJECT_HOME_MISMATCH':
      return 'unreadable.replaced.description';
    case 'WORKFLOW_FINDINGS_OPEN':
      return 'workflowExecution.refusal.findingsOpen';
    case 'WORKFLOW_FINDING_STATE_INVALID':
      return 'workflowExecution.refusal.findingChanged';
    default:
      return 'workflowExecution.refusal.generic';
  }
}
