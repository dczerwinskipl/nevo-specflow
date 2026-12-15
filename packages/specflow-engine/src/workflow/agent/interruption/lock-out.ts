import { WorkflowError } from '../../errors';
import type { AgentAttemptJournal } from '../journal/model';

/**
 * The lock-out of an attempt the owner interrupted (ADR 0037), from its first `interrupting` record
 * on: no Turn, Continue, Take over, Return or owner message of it is accepted, so nothing of it can
 * change between the decision and its commit. Refused `WORKFLOW_ATTEMPT_INTERRUPTED`, naming what to
 * do next.
 */
export function assertNotInterrupted(
  journal:
    Pick<AgentAttemptJournal, 'interruption' | 'postActions' | 'step' | 'attempt'> | undefined,
): void {
  const interruption = journal?.interruption;
  if (interruption === undefined) {
    return;
  }

  const named = `${journal!.step}#${String(journal!.attempt)}`;
  const failed = (journal!.postActions ?? []).some((action) => action.state === 'failed');

  throw new WorkflowError(
    'WORKFLOW_ATTEMPT_INTERRUPTED',
    interruption.state === 'interrupting'
      ? `You interrupted the agent's attempt ${named}, and that is still being recorded: repeat the interrupt to complete it.`
      : failed
        ? `You interrupted the agent's attempt ${named}, and the commit of its work failed: retry the commit, then run the step again.`
        : `You interrupted the agent's attempt ${named}; it takes no more Turns. Run the step again to continue the work.`,
  );
}
