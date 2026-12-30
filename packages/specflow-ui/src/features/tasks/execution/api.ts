import type {
  AbandonSpecificationResult,
  AgentInterruptCheck,
  AgentStepExecutionCheck,
  AgentStepExecutionRequest,
  AgentStepExecutionResult,
  AgentTaskChangeDetails,
  AnswerAgentTaskChangeRequest,
  AnswerAgentTaskChangeResult,
  AnswerFindingRequest,
  AnswerFindingResult,
  ConfirmWorkflowRequest,
  ConfirmWorkflowResult,
  DecideFindingRequest,
  DecideFindingResult,
  SecuredWorkList,
  DropSecuredWorkRequest,
  DropSecuredWorkResult,
  FindingList,
  FinishWorkflowRequest,
  FinishWorkflowResult,
  InterruptAgentStepExecutionRequest,
  InterruptAgentStepExecutionResult,
  ReevaluateWaitRequest,
  ReevaluateWaitResult,
  RejectWorkflowRequest,
  RejectWorkflowResult,
  RestoreSecuredWorkRequest,
  RestoreSecuredWorkResult,
  RetryAttemptCommitRequest,
  RetryAttemptCommitResult,
  ReturnWorkflowRequest,
  ReturnWorkflowResult,
  StartWorkflowRequest,
  StartWorkflowResult,
  StopAgentStepExecutionRequest,
  TakeOverAgentStepExecutionRequest,
  TakeOverAgentStepExecutionResult,
  WithdrawAnswerRequest,
  WithdrawAnswerResult,
  WorkflowHistory,
  StopAgentStepExecutionResult,
  WorkSecureOption,
} from '@nevo/specflow-contracts/workflow';
import type {
  CloseFilesChoice,
  CloseOccupancy,
  ClosePreview,
  CloseResult,
  CloseSpecificationRequest,
  PendingClose,
} from '@nevo/specflow-contracts/specs';
import type { ApiTransport, ErrorCodeRule, ErrorCodeTable } from '../../../api';

/** The workflow subject a command acts on: the Specification, or one of its Tasks. */
export interface WorkflowSubjectRef {
  readonly specId: string;
  readonly taskId?: string;
}

/**
 * `GET /api/specs/:specId/close/preview`: the planned Close: the operation id the confirm sends,
 * what it merges (or why it merges nothing), the agents' discarded work it deletes (ADR 0037) and
 * the files of the worktree it removes (ADR 0045).
 */
export type ClosePreviewResult = Pick<
  ClosePreview,
  | 'operationId'
  | 'merge'
  | 'securedWork'
  | 'setAsideWork'
  | 'worktree'
  | 'via'
  | 'mergedRequest'
  | 'openChangeRequest'
>;

/** `POST .../worktree/close`. `finishAfterExternalMerge`: the person says that the branch was merged elsewhere. */
export interface CloseWorktreeInput {
  readonly operationId: string;
  readonly files?: CloseFilesChoice;
  readonly finishAfterExternalMerge?: true;
}

/**
 * A Close as the Runtime reads or continues it: of a Specification, its worktree or its whole
 * workspace. `completed` and `cleanup-pending` are closed; every other status is unfinished.
 */
export type CloseOperation = NonNullable<PendingClose['operation']>;

/** What names one: its id, and what it closes. */
export type CloseOperationId =
  | Pick<CloseResult, 'kind' | 'operationId'>
  | Pick<
      Extract<CloseOperation, { kind: 'workspace-close' }>,
      'kind' | 'operationId' | 'workspaceId'
    >;

/**
 * Port of manual workflow execution: the owner commands start, finish and return of a Specification
 * or a Task, abandon of a Specification, and its Close (preview, then the Close the preview planned).
 * The Engine decides; the UI only sends what the workflow projection offered
 * (`reference.api.specification-workflow`).
 */
export interface WorkflowExecutionApi {
  start(subject: WorkflowSubjectRef, input: StartWorkflowRequest): Promise<StartWorkflowResult>;
  finish(subject: WorkflowSubjectRef, input: FinishWorkflowRequest): Promise<FinishWorkflowResult>;
  returnTo(
    subject: WorkflowSubjectRef,
    input: ReturnWorkflowRequest,
  ): Promise<ReturnWorkflowResult>;
  reevaluateWait(specId: string, input: ReevaluateWaitRequest): Promise<ReevaluateWaitResult>;
  abandon(specId: string, reason: string): Promise<AbandonSpecificationResult>;
  /**
   * Whether an agent can run the step now, with every reason a start would refuse with, the
   * checkout's baseline included (`GET .../workflow/agent-execution/check`). The dialog reads it
   * when it opens.
   */
  checkAgentExecution(
    subject: WorkflowSubjectRef,
    signal?: AbortSignal,
  ): Promise<AgentStepExecutionCheck>;
  /** Run the step the owner was shown with an agent (`POST .../workflow/agent-execution`). */
  /**
   * The live stages of the start sent under `requestId` (SSE, display only). Absent: a backend
   * without the stream; the dialog then says only that it is starting.
   */
  agentExecutionEventsUrl?(subject: WorkflowSubjectRef, requestId: string): string;
  startAgentExecution(
    subject: WorkflowSubjectRef,
    input: AgentStepExecutionRequest,
  ): Promise<AgentStepExecutionResult>;
  /** Stop the agent of the active agent attempt (`POST .../workflow/agent-execution/stop`). */
  stopAgentExecution(
    subject: WorkflowSubjectRef,
    input: StopAgentStepExecutionRequest,
  ): Promise<StopAgentStepExecutionResult>;
  /** The change of its own Task an attempt proposed, with both texts (`GET .../agent-execution/task-changes`). */
  taskChange(
    subject: WorkflowSubjectRef,
    change: { readonly attemptId: string; readonly proposalId: string },
    signal?: AbortSignal,
  ): Promise<AgentTaskChangeDetails>;
  /** The owner allows or denies it (`POST .../task-changes/answer`); the same answer again is replayed. */
  answerTaskChange(
    subject: WorkflowSubjectRef,
    input: AnswerAgentTaskChangeRequest,
  ): Promise<AnswerAgentTaskChangeResult>;
  /** Retry the failed commit of a finished agent attempt (`POST .../workflow/attempt-commit/retry`). */
  retryAttemptCommit(
    subject: WorkflowSubjectRef,
    input: RetryAttemptCommitRequest,
  ): Promise<RetryAttemptCommitResult>;
  /** Every finding of the subject's run, the closed ones included (`GET .../workflow/findings`). */
  findings(subject: WorkflowSubjectRef, signal?: AbortSignal): Promise<FindingList>;
  /** The owner closes an open finding outside a finish (`POST .../workflow/findings/decision`). */
  decideFinding(
    subject: WorkflowSubjectRef,
    input: DecideFindingRequest,
  ): Promise<DecideFindingResult>;
  /**
   * A person answers an open finding of another step in the attempt they work on, before they finish
   * it (`POST .../workflow/findings/answer`); it closes nothing.
   */
  answerFinding(
    subject: WorkflowSubjectRef,
    input: AnswerFindingRequest,
  ): Promise<AnswerFindingResult>;
  /**
   * Confirm the agent's result that waits for the owner (`POST .../workflow/confirmation/confirm`).
   * While an agent works in the checkout this and Reject are saved and applied after it (ADR 0049).
   */
  confirmResult(
    subject: WorkflowSubjectRef,
    input: ConfirmWorkflowRequest,
  ): Promise<ConfirmWorkflowResult>;
  /** Reject it, with the owner's feedback (`POST .../workflow/confirmation/reject`). */
  rejectResult(
    subject: WorkflowSubjectRef,
    input: RejectWorkflowRequest,
  ): Promise<RejectWorkflowResult>;
  /** Take a saved Confirm or Reject back (`POST .../workflow/confirmation/withdraw`). */
  withdrawAnswer(
    subject: WorkflowSubjectRef,
    input: WithdrawAnswerRequest,
  ): Promise<WithdrawAnswerResult>;
  /** Take over the agent's attempt once its process is proven ended (`POST .../workflow/agent-execution/take-over`). */
  takeOverAgentExecution(
    subject: WorkflowSubjectRef,
    input: TakeOverAgentStepExecutionRequest,
  ): Promise<TakeOverAgentStepExecutionResult>;
  /**
   * Whether the owner can interrupt the stopped agent attempt `step#attempt` now, with the work it
   * commits and the next attempt's agent option (`GET .../workflow/agent-execution/interrupt/check`):
   * the Switch agent dialog reads it when it opens (ADR 0036).
   */
  checkAgentInterrupt(
    subject: WorkflowSubjectRef,
    attempt: { readonly step: string; readonly attempt: number },
    signal?: AbortSignal,
  ): Promise<AgentInterruptCheck>;
  /**
   * End the stopped agent attempt `interrupted` and commit its work in progress under its own
   * attribution (`POST .../workflow/agent-execution/interrupt`, ADR 0036); the next attempt of the
   * step is a separate start.
   */
  interruptAgentExecution(
    subject: WorkflowSubjectRef,
    input: InterruptAgentStepExecutionRequest,
  ): Promise<InterruptAgentStepExecutionResult>;
  /**
   * Whether the Confirm of the held suspension `step#attempt` can discard the agent's work now
   * (`GET .../workflow/agent-execution/secure/check`, ADR 0037): the ⋯ item reads it.
   */
  checkHeldSuspensionSecure(
    subject: WorkflowSubjectRef,
    attempt: { readonly step: string; readonly attempt: number },
    signal?: AbortSignal,
  ): Promise<WorkSecureOption>;
  /**
   * The subject's set-aside and discarded work, newest first (`GET .../workflow/agent-execution/secured-work`);
   * `all`: every subject's of the Specification.
   */
  listSecuredWork(
    subject: WorkflowSubjectRef,
    signal?: AbortSignal,
    options?: { readonly all?: boolean },
  ): Promise<SecuredWorkList>;
  /** Restore it at the next start of its step (`POST .../secured-work/restore`). */
  restoreSecuredWork(
    subject: WorkflowSubjectRef,
    input: RestoreSecuredWorkRequest,
  ): Promise<RestoreSecuredWorkResult>;
  /** Drop it for good (`POST .../secured-work/drop`). */
  dropSecuredWork(
    subject: WorkflowSubjectRef,
    input: DropSecuredWorkRequest,
  ): Promise<DropSecuredWorkResult>;
  /** Every attempt and return of the subject's run, with the agent attempts' work (`GET .../workflow/history`). */
  history(subject: WorkflowSubjectRef, signal?: AbortSignal): Promise<WorkflowHistory>;
  closePreview(specId: string, signal?: AbortSignal): Promise<ClosePreviewResult>;
  /** What else holds the checkout a Close would remove (running agent Turns), without planning it. */
  closeOccupancy(specId: string, signal?: AbortSignal): Promise<CloseOccupancy>;
  /**
   * `securedWork`: the refs and shas the preview named, confirmed; Close deletes exactly those.
   * `files`: the decision about the files of the worktree that the preview asked about.
   */
  close(specId: string, input: CloseSpecificationRequest): Promise<CloseResult>;
  /**
   * The Worktree Close of an archived Specification whose branch is not merged: it merges the branch
   * and removes the worktree (`GET .../worktree/close/preview`, then `POST .../worktree/close`).
   */
  worktreeClosePreview(
    specId: string,
    input?: Pick<CloseWorktreeInput, 'finishAfterExternalMerge'>,
    signal?: AbortSignal,
  ): Promise<ClosePreviewResult>;
  closeWorktree(specId: string, input: CloseWorktreeInput): Promise<CloseResult>;
  /** The Close of the Specification that is to be finished, if any (`GET .../close/pending`). */
  pendingClose(specId: string, signal?: AbortSignal): Promise<PendingClose>;
  /** What is recorded about one Close; 404 when it changed nothing (`GET .../close/operations/:id`). */
  closeOperation(
    specId: string,
    operation: Pick<CloseResult, 'kind' | 'operationId'>,
    signal?: AbortSignal,
  ): Promise<CloseResult>;
  /** Continues an unfinished Close, or the removal of its worktree (`POST .../resume`). */
  resumeClose(
    specId: string,
    operation: CloseOperationId,
    files?: CloseFilesChoice,
  ): Promise<CloseOperation>;
  /**
   * Gives up a Close that waits for its pull request (`POST .../close/operations/:id/cancel`). It is
   * over once the answer is `cancelled`; until then SpecFlow goes on with the cancel.
   */
  cancelClose(specId: string, operationId: string): Promise<CloseResult>;
}

const unavailable: ErrorCodeRule = { kind: 'unavailable', outcome: 'not-applied' };

/**
 * The Close refusals whose status alone would read as a lost answer (503): the Runtime did answer,
 * and says why. `GIT_OPERATION_UNCERTAIN` stays unknown: the Engine cannot tell what Git did. Every
 * other Close code keeps its status.
 */
export const closeErrorCodes: ErrorCodeTable = {
  CLOSE_BLOCKED: { kind: 'conflict', outcome: 'not-applied' },
  ...Object.fromEntries(
    [
      'CLOSE_UNAVAILABLE',
      'CLOSE_SECURED_WORK_UNREADABLE',
      'CLOSE_SECURED_WORK_DELETION_FAILED',
      'CLOSE_RECOVERY_REQUIRED',
      'CLOSE_JOURNAL_CORRUPT',
      'REGISTRY_NOT_FOUND',
      'REGISTRY_RECOVERY_REQUIRED',
      'REGISTRY_CORRUPT',
      'REGISTRY_UNSUPPORTED_VERSION',
      'REGISTRY_PROJECT_MISMATCH',
      'REGISTRY_WORKSPACE_UNAVAILABLE',
      'REGISTRY_WORKSPACE_MISMATCH',
      'GIT_POLICY_INVALID',
      'GIT_UNAVAILABLE',
      'NOT_GIT_REPOSITORY',
      'GIT_OPERATION_FAILED',
      'COMMIT_FAILED',
      'WORKTREE_MEMBERSHIP_MISMATCH',
      'SPEC_SOURCE_INVALID',
      'ENGINE_UNAVAILABLE',
    ].map((code) => [code, unavailable]),
  ),
};

const workflowBase = ({ specId, taskId }: WorkflowSubjectRef) =>
  `/api/specs/${encodeURIComponent(specId)}${
    taskId === undefined ? '' : `/tasks/${encodeURIComponent(taskId)}`
  }/workflow`;
const specBase = (specId: string) => `/api/specs/${encodeURIComponent(specId)}`;

/** The operations of a Close live under what it closes: the Specification, its worktree or its workspace. */
function closeOperationsBase(
  specId: string,
  operation:
    | Pick<CloseResult, 'kind'>
    | Pick<Extract<CloseOperation, { kind: 'workspace-close' }>, 'kind' | 'workspaceId'>,
): string {
  switch (operation.kind) {
    case 'specification-close':
      return `${specBase(specId)}/close/operations`;
    case 'worktree-close':
      return `${specBase(specId)}/worktree/close/operations`;
    case 'workspace-close':
      return `/api/workspaces/${encodeURIComponent(operation.workspaceId)}/close/operations`;
  }
}

export function createRuntimeWorkflowExecutionApi(transport: ApiTransport): WorkflowExecutionApi {
  return {
    start: (subject, input) =>
      transport.post(`${workflowBase(subject)}/start`, input, { operation: 'workflow.start' }),
    finish: (subject, input) =>
      transport.post(`${workflowBase(subject)}/finish`, input, { operation: 'workflow.finish' }),
    returnTo: (subject, input) =>
      transport.post(`${workflowBase(subject)}/return`, input, { operation: 'workflow.return' }),
    reevaluateWait: (specId, input) =>
      transport.post(`${specBase(specId)}/workflow/reevaluate-wait`, input, {
        operation: 'workflow.reevaluate-wait',
      }),
    abandon: (specId, reason) =>
      transport.post(
        `${specBase(specId)}/workflow/abandon`,
        { reason },
        { operation: 'workflow.abandon' },
      ),
    checkAgentExecution: (subject, signal) =>
      transport.get(`${workflowBase(subject)}/agent-execution/check`, {
        signal,
        operation: 'workflow.agent-execution-check',
      }),
    startAgentExecution: (subject, input) =>
      transport.post(`${workflowBase(subject)}/agent-execution`, input, {
        operation: 'workflow.agent-execution',
      }),
    agentExecutionEventsUrl: (subject, requestId) =>
      `${workflowBase(subject)}/agent-execution/${encodeURIComponent(requestId)}/events`,
    stopAgentExecution: (subject, input) =>
      transport.post(`${workflowBase(subject)}/agent-execution/stop`, input, {
        operation: 'workflow.agent-execution-stop',
      }),
    taskChange: (subject, { attemptId, proposalId }, signal) =>
      transport.get(`${workflowBase(subject)}/agent-execution/task-changes`, {
        signal,
        params: { attemptId, proposalId },
        operation: 'workflow.task-change',
      }),
    answerTaskChange: (subject, input) =>
      transport.post(`${workflowBase(subject)}/agent-execution/task-changes/answer`, input, {
        operation: 'workflow.task-change-answer',
      }),
    retryAttemptCommit: (subject, input) =>
      transport.post(`${workflowBase(subject)}/attempt-commit/retry`, input, {
        operation: 'workflow.attempt-commit-retry',
      }),
    findings: (subject, signal) =>
      transport.get(`${workflowBase(subject)}/findings`, {
        operation: 'workflow.findings',
        ...(signal ? { signal } : {}),
      }),
    decideFinding: (subject, input) =>
      transport.post(`${workflowBase(subject)}/findings/decision`, input, {
        operation: 'workflow.findings-decision',
      }),
    answerFinding: (subject, input) =>
      transport.post(`${workflowBase(subject)}/findings/answer`, input, {
        operation: 'workflow.findings-answer',
      }),
    confirmResult: (subject, input) =>
      transport.post(`${workflowBase(subject)}/confirmation/confirm`, input, {
        operation: 'workflow.confirm',
      }),
    rejectResult: (subject, input) =>
      transport.post(`${workflowBase(subject)}/confirmation/reject`, input, {
        operation: 'workflow.reject',
      }),
    withdrawAnswer: (subject, input) =>
      transport.post(`${workflowBase(subject)}/confirmation/withdraw`, input, {
        operation: 'workflow.withdraw-answer',
      }),
    takeOverAgentExecution: (subject, input) =>
      transport.post(`${workflowBase(subject)}/agent-execution/take-over`, input, {
        operation: 'workflow.agent-execution-take-over',
      }),
    checkAgentInterrupt: (subject, { step, attempt }, signal) =>
      transport.get(`${workflowBase(subject)}/agent-execution/interrupt/check`, {
        signal,
        params: { step, attempt },
        operation: 'workflow.agent-execution-interrupt-check',
      }),
    interruptAgentExecution: (subject, input) =>
      transport.post(`${workflowBase(subject)}/agent-execution/interrupt`, input, {
        operation: 'workflow.agent-execution-interrupt',
      }),
    checkHeldSuspensionSecure: (subject, { step, attempt }, signal) =>
      transport.get(`${workflowBase(subject)}/agent-execution/secure/check`, {
        signal,
        params: { step, attempt },
        operation: 'workflow.agent-execution-discard-check',
      }),
    listSecuredWork: (subject, signal, options) =>
      transport.get(`${workflowBase(subject)}/agent-execution/secured-work`, {
        signal,
        ...(options?.all === true ? { params: { all: true } } : {}),
        operation: 'workflow.secured-work',
      }),
    restoreSecuredWork: (subject, input) =>
      transport.post(`${workflowBase(subject)}/agent-execution/secured-work/restore`, input, {
        operation: 'workflow.secured-work-restore',
      }),
    dropSecuredWork: (subject, input) =>
      transport.post(`${workflowBase(subject)}/agent-execution/secured-work/drop`, input, {
        operation: 'workflow.secured-work-drop',
      }),
    history: (subject, signal) =>
      transport.get(`${workflowBase(subject)}/history`, {
        signal,
        operation: 'workflow.history',
      }),
    closePreview: (specId, signal) =>
      transport.get(`${specBase(specId)}/close/preview`, {
        signal,
        operation: 'workflow.close-preview',
      }),
    closeOccupancy: (specId, signal) =>
      transport.get(`${specBase(specId)}/close/occupancy`, {
        signal,
        operation: 'workflow.close-occupancy',
      }),
    close: (specId, input) =>
      transport.post(`${specBase(specId)}/close`, input, { operation: 'workflow.close' }),
    worktreeClosePreview: (specId, input, signal) =>
      transport.get(
        `${specBase(specId)}/worktree/close/preview${
          input?.finishAfterExternalMerge ? '?finishAfterExternalMerge=true' : ''
        }`,
        { signal, operation: 'workflow.close-preview' },
      ),
    closeWorktree: (specId, input) =>
      transport.post(`${specBase(specId)}/worktree/close`, input, { operation: 'workflow.close' }),
    pendingClose: (specId, signal) =>
      transport.get(`${specBase(specId)}/close/pending`, {
        signal,
        operation: 'workflow.close-pending',
      }),
    closeOperation: (specId, operation, signal) =>
      transport.get(
        `${closeOperationsBase(specId, operation)}/${encodeURIComponent(operation.operationId)}`,
        { signal, operation: 'workflow.close-operation' },
      ),
    resumeClose: (specId, operation, files) =>
      transport.post(
        `${closeOperationsBase(specId, operation)}/${encodeURIComponent(operation.operationId)}/resume`,
        files === undefined ? {} : { files },
        { operation: 'workflow.close-resume' },
      ),
    cancelClose: (specId, operationId) =>
      transport.post(
        `${specBase(specId)}/close/operations/${encodeURIComponent(operationId)}/cancel`,
        {},
        { operation: 'workflow.close-cancel' },
      ),
  };
}
