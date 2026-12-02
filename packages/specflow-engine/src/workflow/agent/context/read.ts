import { ANY_TASK_TYPE } from '@nevo/specflow-contracts/documents';
import { findStep } from '@nevo/workflow';

import type { ExecutionCatalogue } from '../../definitions/catalogue';
import type { WorkStep } from '../../definitions/model';
import { WorkflowError } from '../../errors';
import {
  executionTasks,
  loadSubject,
  loadTask,
  type WorkflowDependencies,
} from '../../operations/loaded-execution';
import type { AgentStepContext } from '../../operations/agent-step-context';
import { compileStepContext, type StepContext } from '../../operations/step-context';
import { forOneRead } from '../../operations/task-references';
import type { WorkflowSubject } from '../../state/model';
import { gatherAgentContext, type AgentContextSource, type ProfileReference } from './gather';

/** The agent profile the work step's agent archetype names, if any. */
export function profileOfStep(
  catalogue: ExecutionCatalogue,
  step: WorkStep,
): ProfileReference | undefined {
  const id = step.annotations.archetype;
  const profile = id !== undefined ? catalogue.archetype(id)?.profile : undefined;

  return id !== undefined && profile !== undefined ? { archetype: id, path: profile } : undefined;
}

/**
 * The step context of the active attempt of a subject, with the agent data (D13): what
 * `nevo-specflow workflow context` prints. Read-only: it runs no gate, writes nothing and starts
 * nothing; a subject without an active step is refused (`WORKFLOW_POSITION_INVALID`).
 */
export function readStepContext(
  dependencies: WorkflowDependencies,
  source: AgentContextSource,
  subject: WorkflowSubject,
): Promise<StepContext> {
  return dependencies.serialize(() => stepContextInSection(dependencies, source, subject));
}

/** {@link readStepContext} for a caller that holds the `serialize` section already. */
export async function stepContextInSection(
  dependencies: WorkflowDependencies,
  source: AgentContextSource,
  subject: WorkflowSubject,
): Promise<StepContext> {
  const reading = forOneRead(dependencies);
  const snapshot = await dependencies.store.read(subject.specId);
  const loaded = loadSubject(dependencies.catalogue, snapshot, subject);
  const position = loaded.run.position;
  const step = position.state === 'active' ? findStep(loaded.definition, position.step) : undefined;
  if (position.state !== 'active' || step?.kind !== 'work') {
    throw new WorkflowError(
      'WORKFLOW_POSITION_INVALID',
      'No step is active: start the next step first.',
    );
  }

  return compileStepContext({
    subject,
    run: loaded.run,
    definition: loaded.definition,
    step,
    attempt: position.attempt,
    catalogue: dependencies.catalogue,
    ...(loaded.task ? { task: loaded.task } : {}),
    agent: await gatherAgentContext(
      reading,
      source,
      subject,
      loaded.task,
      profileOfStep(dependencies.catalogue, step),
    ),
    allowedTaskTypes: snapshot.specification?.value.taskTypes ?? [ANY_TASK_TYPE],
    ...executionTasks(dependencies.catalogue, snapshot),
  });
}

/**
 * The agent data of a subject at any position (a Task that has not started included), inside the
 * caller's `serialize` section: what the start of an agent attempt briefs its Turn with and records
 * the digest of (`startAgentAttempt`). Read-only.
 */
export async function agentContextInSection(
  dependencies: WorkflowDependencies,
  source: AgentContextSource,
  subject: WorkflowSubject,
  /** The work step the attempt works on: its agent archetype's profile is resolved. */
  step?: WorkStep,
): Promise<AgentStepContext> {
  const task =
    subject.kind === 'task'
      ? loadTask(
          dependencies.catalogue,
          await dependencies.store.read(subject.specId),
          subject.taskId,
        ).task
      : undefined;

  return gatherAgentContext(
    forOneRead(dependencies),
    source,
    subject,
    task,
    step ? profileOfStep(dependencies.catalogue, step) : undefined,
  );
}
