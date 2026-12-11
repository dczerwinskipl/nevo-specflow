import type { AgentTaskScope, SpecFlowEngine } from '../../../application';
import { readExecutionJournal } from '../../../execution/journal';
import { engineExecutionStore, loadExecutionCatalogue } from '../../composition';
import { filesystemAgentAttemptJournal } from '../journal/store';
import { agentAttemptScope } from './attempt';

/**
 * The Task subject of the agent attempt whose Turn is the execution `executionId`, with whether its
 * step lets it change that Task's scope (`task.md`), from what the Engine recorded (the execution's
 * durable intent, the attempt journal and the pinned step definition), never from a request: the
 * port `SpecFlowEngine.agentTaskScope`. `undefined` when the execution is not a Turn of an agent
 * attempt (an ad hoc Turn) or the attempt's subject is a Specification (a `produces: tasks` step
 * writing its drafts' documents). Lock-free; no Git.
 */
export async function agentExecutionTaskScope(
  engine: SpecFlowEngine,
  executionId: string,
): Promise<AgentTaskScope | undefined> {
  const attemptId = (await readExecutionJournal(engine.context, executionId))?.intent.attempt
    ?.attemptId;
  if (attemptId === undefined) {
    return undefined;
  }

  const found = await agentAttemptScope(
    {
      journal: filesystemAgentAttemptJournal(engine.context),
      workflow: {
        catalogue: await loadExecutionCatalogue(engine),
        store: engineExecutionStore(engine, undefined),
      },
    },
    attemptId,
  );
  const scope = found?.scope;
  if (scope?.taskId === undefined) {
    return undefined;
  }

  return { specId: scope.specId, taskId: scope.taskId, editable: scope.taskScope === 'editable' };
}
