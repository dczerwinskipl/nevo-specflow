import type {
  AnswerFindingInput,
  AnswerFindingResult,
  AbandonSpecificationInput,
  AbandonSpecificationResult,
  ActionProjection,
  ConfirmAgentResultInput,
  ConfirmAgentResultResult,
  DecideFindingInput,
  DecideFindingResult,
  FindingList,
  FinishStepInput,
  RejectAgentResultInput,
  RejectAgentResultResult,
  SavedAnswerResult,
  WithdrawAnswerInput,
  WithdrawAnswerResult,
  FinishStepResult,
  OwnerActor,
  OwnerReturnResult,
  ReevaluateWaitInput,
  ReevaluateWaitResult,
  ReturnToStepInput,
  RetryAgentAttemptCommitInput,
  RetryAgentAttemptCommitResult,
  StartResult,
  WorkflowHistory,
  WorkflowHistoryOptions,
  WorkflowSubject,
} from '@nevo/specflow-engine';

import type { RequestAuthorization } from '../auth';

/**
 * What the workflow routes need from the Engine, in the Engine's own shapes. The routes authorize,
 * derive the owner actor from the authenticated caller and map refusals; every workflow rule lives
 * behind this port. A port that fails throws the Engine's `WorkflowError`s.
 */
export interface WorkflowPort {
  actions(subject: WorkflowSubject, authz?: RequestAuthorization): Promise<ActionProjection>;
  start(input: {
    readonly subject: WorkflowSubject;
    readonly actor: OwnerActor;
    readonly expectedWorkflowRevision?: string;
  }): Promise<StartResult>;
  finish(input: FinishStepInput): Promise<FinishStepResult>;
  /** Every finding of the subject's run, the closed ones included (read-only). */
  findings(subject: WorkflowSubject): Promise<FindingList>;
  /** The owner's decision about an open finding outside a finish (ADR 0040). */
  decideFinding(input: DecideFindingInput): Promise<DecideFindingResult>;
  /** A person's answer to a finding, saved in the attempt they work on (ADR 0040). */
  answerFinding(input: AnswerFindingInput): Promise<AnswerFindingResult>;
  /**
   * The owner's Return: applied now, or (D19) recorded on the agent attempt whose Turn may still
   * run. `principal` is the caller as the Session routes name it (the Turn is stopped as theirs).
   */
  return(input: ReturnToStepInput, principal: string): Promise<OwnerReturnResult>;
  /** The subject's Workflow history, an agent attempt with its step events and work (read-only). */
  history(subject: WorkflowSubject, options?: WorkflowHistoryOptions): Promise<WorkflowHistory>;
  reevaluateWait(input: ReevaluateWaitInput): Promise<ReevaluateWaitResult>;
  abandon(input: AbandonSpecificationInput): Promise<AbandonSpecificationResult>;
  /** The owner's Retry commit of a finished agent attempt whose commit failed or is pending (D15). */
  retryAttemptCommit(input: RetryAgentAttemptCommitInput): Promise<RetryAgentAttemptCommitResult>;
  /** The owner's Confirm of an agent's result that waits for them (D17); saved while an agent works. */
  confirm(input: ConfirmAgentResultInput): Promise<ConfirmAgentResultResult | SavedAnswerResult>;
  /** The owner's Reject of that result: back to its step with the owner's feedback. */
  reject(input: RejectAgentResultInput): Promise<RejectAgentResultResult | SavedAnswerResult>;
  /** The owner takes a saved Confirm or Reject back (ADR 0049). */
  withdrawAnswer(input: WithdrawAnswerInput): Promise<WithdrawAnswerResult>;
}
