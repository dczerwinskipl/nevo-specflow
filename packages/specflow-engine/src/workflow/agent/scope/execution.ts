import type { AgentTaskScopeWrite, SpecFlowEngine } from '../../../application';
import { readExecutionJournal } from '../../../execution/journal';
import { engineExecutionStore, loadExecutionCatalogue } from '../../composition';
import { WorkflowError } from '../../errors';
import { assertAgentDraftTask } from '../../operations/task-resource';
import { filesystemAgentAttemptJournal } from '../journal/store';
import { agentAttemptScope } from './attempt';

/**
 * Whether the Turn of the agent execution `executionId` may change the scope (`task.md`) of the Task
 * `target`, judged from what the Engine recorded (the execution's durable intent, the attempt
 * journal, the pinned step definition and, for a Specification attempt, the Task's draft origin),
 * never from a request: the port `SpecFlowEngine.agentTaskScopeWrite`.
 *
 * A Task attempt changes only its own Task's `task.md`, and only when its step declares
 * `taskScope: edit`. A Specification attempt changes only the `task.md` of a draft its producing step
 * owns, in its active attempt (`assertAgentDraftTask`, the rule the broker applies before it writes
 * a draft's documents). An execution that names no attempt (an ad hoc Turn) is not judged here.
 * Anything that cannot be resolved (the execution, the attempt journal, the pinned step) is
 * `unresolved`, which the write refuses: that state should never exist. Lock-free; no Git.
 */
export async function judgeAgentTaskScopeWrite(
  engine: SpecFlowEngine,
  executionId: string,
  target: { readonly specId: string; readonly taskId: string },
): Promise<AgentTaskScopeWrite> {
  const execution = await readExecutionJournal(engine.context, executionId);
  if (execution === undefined) {
    return { kind: 'unresolved' };
  }

  const attemptId = execution.intent.attempt?.attemptId;
  if (attemptId === undefined) {
    return { kind: 'not-an-attempt' };
  }

  const workflow = {
    catalogue: await loadExecutionCatalogue(engine),
    store: engineExecutionStore(engine, undefined),
  };
  let found;
  try {
    found = await agentAttemptScope(
      { journal: filesystemAgentAttemptJournal(engine.context), workflow },
      attemptId,
    );
  } catch (error) {
    // The pinned definition or the run cannot be loaded.
    if (error instanceof WorkflowError) {
      return { kind: 'unresolved' };
    }

    throw error;
  }

  if (!found?.stepFound) {
    return { kind: 'unresolved' };
  }

  const { scope, journal } = found;
  if (scope.taskId !== undefined) {
    if (scope.specId !== target.specId || scope.taskId !== target.taskId) {
      return { kind: 'other-task', ownTaskId: scope.taskId };
    }

    return { kind: scope.taskScope === 'editable' ? 'allowed' : 'read-only' };
  }

  if (scope.specId !== target.specId) {
    return { kind: 'not-a-draft' };
  }

  try {
    await assertAgentDraftTask(workflow, {
      specId: target.specId,
      taskId: target.taskId,
      actor: journal.actor,
      agentAttempt: { attemptId },
    });
  } catch (error) {
    if (error instanceof WorkflowError) {
      return { kind: 'not-a-draft' };
    }

    throw error;
  }

  return { kind: 'allowed' };
}
