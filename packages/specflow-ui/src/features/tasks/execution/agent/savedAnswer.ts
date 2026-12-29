import type { ResultAnswer } from '@nevo/specflow-contracts/workflow';
import { workflowRefusalKey, workflowRefusalOf } from '../refusal';

type AnswerRefusal = NonNullable<ResultAnswer['reason']>;

/** The facts of the owner's answer (ADR 0049) that `position.answer` and `activeWorks` both carry. */
type AnswerState = Pick<ResultAnswer, 'state' | 'decision'> & {
  readonly reason?: AnswerRefusal | undefined;
};

/**
 * Git took no commit when the saved answer was tried last (`COMMIT_BLOCKED`), for example because
 * another Git program holds the index. It is tried again, but a leftover lock only a person removes.
 */
export const isGitInTheWay = (answer: AnswerState | undefined): boolean =>
  answer?.state === 'saved' && answer.reason?.code === 'COMMIT_BLOCKED';

/** What refused the answer is looked at, or finished, on the Repository screen. */
export const isRepairedInRepository = ({ code }: AnswerRefusal): boolean =>
  code === 'COMMIT_BLOCKED' || code === 'SPEC_BUSY' || code === 'WORKFLOW_TASK_BUSY';

/** Why the answer could not be applied, behind the (i) of "could not be applied". */
export function answerRefusalKey({ code }: AnswerRefusal) {
  switch (code) {
    // The answer comes back for these only when the owner has to finish a commit of documents.
    case 'WORKFLOW_TASK_BUSY':
    case 'SPEC_BUSY':
      return 'workflowExecution.answer.documentCommit' as const;
    // It does not pass by itself, unlike a held index (`isGitInTheWay`).
    case 'COMMIT_BLOCKED':
      return 'workflowExecution.answer.commitBlocked' as const;
    // The refusal texts name the Tasks, which a stored reason does not list.
    case 'WORKFLOW_TASKS_OPEN':
      return 'workflowExecution.agentAttempt.refused.tasksOpen' as const;
    case 'WORKFLOW_TASKS_UNDECIDED':
      return 'workflowExecution.agentAttempt.refused.tasksUndecided' as const;
    default:
      return workflowRefusalKey({ ...workflowRefusalOf(undefined), code });
  }
}
