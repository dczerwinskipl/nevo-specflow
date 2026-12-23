import { findingDecisionsOf } from '../../findings/fold';
import { ANY_TASK_TYPE } from '@nevo/specflow-contracts/documents';
import { findStep } from '@nevo/workflow';

import type { ExecutionCatalogue } from '../../definitions/catalogue';
import type { WorkStep } from '../../definitions/model';
import { WorkflowError } from '../../errors';
import {
  executionTasks,
  loadSubject,
  loadTask,
  type LoadedSubject,
  type WorkflowDependencies,
} from '../../operations/loaded-execution';
import type { AgentStepContext, ContextProfile } from '../../operations/agent-step-context';
import { compileStepContext, type StepContext } from '../../operations/step-context';
import type { StepNotes } from '../../operations/step-notes';
import { forOneRead } from '../../operations/task-references';
import type { WorkflowSubject } from '../../state/model';
import type { ExecutionSnapshot } from '../../state/store';
import { readAgentNoteEntries } from '../../notes/read';
import { selectStepNotes } from '../../notes/step-notes';
import {
  gatherAgentContext,
  resolveAgentProfile,
  type AgentContextSource,
  type ProfileReference,
} from './gather';
import { withAttemptCommits, type AttemptCommitLimits } from './attempt-commits';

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
 * The step's agent profile resolved in the Specification's checkout, without reading anything else
 * of the agent context: what an agent start checks before the owner's commit. Read-only; refuses
 * `WORKFLOW_NOT_CONFIGURED` when the profile does not resolve.
 */
export async function resolveStepProfile(
  catalogue: ExecutionCatalogue,
  source: AgentContextSource,
  specId: string,
  step: WorkStep,
): Promise<ContextProfile | undefined> {
  const profile = profileOfStep(catalogue, step);

  return profile ? resolveAgentProfile(source, specId, profile) : undefined;
}

/**
 * Why the agent profile of an agent archetype cannot be used in the Specification's checkout now,
 * in plain words, or `undefined` when it can (or the archetype names none): the explain-before-action
 * check of Run with agent and Continue. Read-only.
 */
export async function agentProfileProblem(
  catalogue: ExecutionCatalogue,
  source: AgentContextSource,
  specId: string,
  archetype: string,
): Promise<string | undefined> {
  const path = catalogue.archetype(archetype)?.profile;
  if (path === undefined) {
    return undefined;
  }

  try {
    await resolveAgentProfile(source, specId, { archetype, path });

    return undefined;
  } catch (error) {
    if (error instanceof WorkflowError && error.code === 'WORKFLOW_NOT_CONFIGURED') {
      return error.message;
    }

    throw error;
  }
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

/**
 * {@link readStepContext} for a caller that holds the `serialize` section already. `commitLimits`:
 * look up the commits of only the prior work a brief shows (`PRIOR_WORK_BRIEF_LIMITS`); absent:
 * all of it (`workflow context`, the full read).
 */
export async function stepContextInSection(
  dependencies: WorkflowDependencies,
  source: AgentContextSource,
  subject: WorkflowSubject,
  commitLimits?: AttemptCommitLimits,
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

  const context = compileStepContext({
    subject,
    run: loaded.run,
    definition: loaded.definition,
    step,
    attempt: position.attempt,
    findingDecisions: findingDecisionsOf(snapshot, subject),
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

  const notes = await stepNotesOf(dependencies, snapshot, loaded, position);

  return withAttemptCommits(source, notes ? { ...context, notes } : context, commitLimits);
}

/** The agent notes of the attempt at `position` ({@link selectStepNotes}), from the loaded state. */
async function stepNotesOf(
  dependencies: WorkflowDependencies,
  snapshot: ExecutionSnapshot,
  loaded: LoadedSubject,
  position: { readonly step: string; readonly attempt: number },
): Promise<StepNotes | undefined> {
  return selectStepNotes({
    entries: await readAgentNoteEntries(dependencies.store, loaded.subject.specId, snapshot),
    subject: loaded.subject,
    run: loaded.run,
    step: position.step,
    attempt: position.attempt,
    escalates: (stepId, transitionId) =>
      findStep(loaded.definition, stepId)?.transitions.find(
        (candidate) => candidate.id === transitionId,
      )?.annotations.escalate === true,
  });
}

/**
 * The agent notes of the subject's active attempt, for a caller that holds the `serialize` section
 * and has the rest of the step context already: the start of an agent attempt, so its Turn is
 * briefed with the notes {@link stepContextInSection} would read. Read-only.
 */
export async function stepNotesInSection(
  dependencies: WorkflowDependencies,
  subject: WorkflowSubject,
): Promise<StepNotes | undefined> {
  const snapshot = await dependencies.store.read(subject.specId);
  const loaded = loadSubject(dependencies.catalogue, snapshot, subject);
  const { position } = loaded.run;

  return position.state === 'active'
    ? stepNotesOf(dependencies, snapshot, loaded, position)
    : undefined;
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
