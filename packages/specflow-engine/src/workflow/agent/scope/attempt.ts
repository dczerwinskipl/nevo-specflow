import { activeAttempt, findStep } from '@nevo/workflow';

import type { ExecutionCatalogue } from '../../definitions/catalogue';
import { sessionPolicyOf, type WorkflowStep } from '../../definitions/model';
import { runReadRequest } from '../../../project/request-verification-memo';
import {
  loadSubject,
  loadTask,
  type WorkflowDependencies,
} from '../../operations/loaded-execution';
import {
  agentAttemptBindingOf,
  type AgentActor,
  type AgentAttemptBinding,
  type WorkflowSubject,
} from '../../state/model';
import type { AgentAttemptDependencies } from '../dependencies';
import type { AgentAttemptJournal } from '../journal/model';
import { deriveAgentScope, type AgentWriteScope } from './scope';

/**
 * Whether the step's agent continues other agents' work (its archetype's `sessionPolicy` is `any`,
 * or the step names no archetype), so it may read a predecessor's conversation. An archetype the
 * catalogue no longer has is not trusted to be one: it reads nothing.
 */
export function readsPredecessor(
  catalogue: Pick<ExecutionCatalogue, 'archetype'>,
  step: WorkflowStep | undefined,
): boolean {
  if (step?.kind !== 'work') {
    return false;
  }

  const id = step.annotations.archetype;
  if (id === undefined) {
    return true;
  }

  const archetype = catalogue.archetype(id);

  return archetype !== undefined && sessionPolicyOf(archetype) === 'any';
}

/**
 * The write scope of a Turn of the agent attempt `attemptId`, derived from what the Engine recorded
 * for it (its journal and the step's definition), never from the request that dispatches the Turn:
 * the attempt's subject and position, Task drafts only when its step declares `produces: tasks`, and
 * a Task subject's `task.md` only when its step declares `taskScope: edit`. `stepFound` says whether
 * the pinned definition still has the attempt's step as a work step (a scope without it grants no
 * step fact). `undefined` when no attempt has this id.
 */
export async function agentAttemptScope(
  dependencies: Pick<AgentAttemptDependencies, 'journal'> & {
    readonly workflow: Pick<WorkflowDependencies, 'catalogue' | 'store'>;
  },
  attemptId: string,
): Promise<
  | {
      readonly scope: AgentWriteScope;
      readonly journal: AgentAttemptJournal;
      readonly stepFound: boolean;
    }
  | undefined
> {
  const journal = await dependencies.journal.read(attemptId);
  if (!journal) {
    return undefined;
  }

  const { workflow } = dependencies;
  const snapshot = await workflow.store.read(journal.subject.specId);
  const { definition } = loadSubject(workflow.catalogue, snapshot, journal.subject);
  const step = findStep(definition, journal.step);
  const scope = deriveAgentScope({
    kind: 'attempt',
    specId: journal.subject.specId,
    ...(journal.subject.kind === 'task' ? { taskId: journal.subject.taskId } : {}),
    attemptId,
    step: journal.step,
    attempt: journal.attempt,
    producesTasks: step?.kind === 'work' && step.annotations.produces === 'tasks',
    taskScopeEditable: step?.kind === 'work' && step.annotations.taskScope === 'edit',
    readsPredecessor: readsPredecessor(workflow.catalogue, step),
  });

  return { scope, journal, stepFound: step?.kind === 'work' };
}

/**
 * The agent attempt the subject's active step is in (started by agent step execution), or `undefined` when no
 * step is active (the subject's run has not started included: an agent may start its first step)
 * or its attempt is a person's. Read-only and lock-free, and an Engine read request:
 * the snapshot read verifies the Project Home and checkout from on-disk evidence and spawns no Git
 * process (a projection reads it on every request).
 */
export function activeAgentAttempt(
  workflow: Pick<WorkflowDependencies, 'catalogue' | 'store'>,
  subject: WorkflowSubject,
): Promise<
  | {
      readonly attemptId: string;
      readonly workspaceId: string;
      readonly step: string;
      readonly attempt: number;
      readonly launch?: AgentAttemptBinding['launch'];
      readonly actor: AgentActor;
      readonly startedAt: string;
    }
  | undefined
> {
  return runReadRequest(async () => {
    const snapshot = await workflow.store.read(subject.specId);
    const started =
      subject.kind === 'specification'
        ? snapshot.specification !== undefined
        : loadTask(workflow.catalogue, snapshot, subject.taskId).run !== undefined;
    if (!started) {
      return undefined;
    }

    const run = loadSubject(workflow.catalogue, snapshot, subject).run;
    const active = activeAttempt(run);
    const binding = agentAttemptBindingOf(active);

    return active?.actor?.class === 'agent' && binding && run.position.state === 'active'
      ? {
          attemptId: binding.attemptId,
          workspaceId: binding.workspaceId,
          step: active.step,
          attempt: active.attempt,
          ...(binding.launch !== undefined ? { launch: binding.launch } : {}),
          actor: active.actor,
          startedAt: active.startedAt,
        }
      : undefined;
  });
}
