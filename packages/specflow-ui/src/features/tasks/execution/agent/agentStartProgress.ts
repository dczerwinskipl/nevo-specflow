import type { AgentStepExecutionStep } from '@nevo/specflow-contracts/operations';
import { message, type Message } from '../../../../i18n/message';
import type { OperationProgressStep } from '../../../../shared/operations/progress/OperationProgress';
import type { OperationStepView } from '../../../../shared/operations/progress/progressState';

/** Accessible name of the start's checklist. */
export const agentStartProgressLabel: Message = message('workflowExecution.agent.progress.label');

/**
 * What each stage of an agent start is called (the public `agent-step-execution` vocabulary).
 * Exhaustive by type: a new stage cannot ship without its copy.
 */
const stageTitles = {
  checking: message('workflowExecution.agent.progress.checking'),
  recording: message('workflowExecution.agent.progress.recording'),
  'opening-session': message('workflowExecution.agent.progress.opening-session'),
  'starting-agent': message('workflowExecution.agent.progress.starting-agent'),
} satisfies Record<AgentStepExecutionStep, Message>;

const preparingSessionTitle = message('workflowExecution.agent.progress.preparing-session');

/**
 * The stages the Runtime reported, in the owner's words: skipped ones are left out (a continued
 * Session opens none) and a stage this build does not know is left out too (it is display only).
 * When reusing an existing Session, any session-preparation stage reflects that reuse.
 */
export function agentStartProgressSteps(
  steps: readonly OperationStepView[],
  options?: { readonly reusing?: boolean | undefined },
): readonly OperationProgressStep[] {
  return steps.flatMap((step) => {
    const label =
      options?.reusing && step.id === 'opening-session'
        ? preparingSessionTitle
        : (stageTitles as Readonly<Record<string, Message | undefined>>)[step.id];

    return step.status === 'skipped' || label === undefined
      ? []
      : [{ id: step.id, label, status: step.status }];
  });
}
