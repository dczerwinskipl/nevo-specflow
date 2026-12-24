import {
  decide,
  findStep,
  lastArrival,
  type DeclaredEffect,
  type WorkflowDecision,
  type WorkflowIntent,
} from '@nevo/workflow';

import type { ExecutionCatalogue } from '../definitions/catalogue';
import type { SpecFlowAnnotations, WorkflowDefinition } from '../definitions/model';
import { resolveContinuation, type ContinuationDecision } from '../continuation/resolve';
import { WorkflowError } from '../errors';
import {
  allTasksClosed,
  applyTaskEffects,
  blockingTasks,
  isTaskClosed,
  tasksOpenAtCompletion,
  tasksStuck,
  TasksOpenError,
  TasksUndecidedError,
  undecidedTasks,
} from '../tasks/tasks';
import {
  isTaskEscalated,
  type ExecutionTask,
  type WorkflowActor,
  type WorkflowRun,
  type WorkflowSubject,
} from '../state/model';
import {
  completionNotesOf,
  NotesOpenError,
  NotesUnreadableError,
  openNotesOf,
  type CompletionNotes,
} from '../state/completion-notes';
import { DecisionsOpenError, openDecisionsOf } from '../state/decision-requests';
import { noteTasksOf } from '../state/note-fold';
import type { AgentNoteFiles, ExecutionSnapshot, WorkflowStore } from '../state/store';
import { pinnedDefinitionIfUnchanged } from './loaded-execution';
import type { ExecutionWorkingSet } from './working-set';

/**
 * The SpecFlow side of a coordinator decision: Task effects, the Task events that settle a wait
 * step, and the continuation decision. All of it lands in the same working set, so it becomes
 * durable in one change. The decisions are derived from the planned state ({@link continuationOf},
 * {@link waitDecision}), exactly as inspection derives attention, so an operation's result and a
 * later inspection agree.
 */

export type Decision = WorkflowDecision<SpecFlowAnnotations, WorkflowActor>;

export interface AdvanceContext {
  readonly set: ExecutionWorkingSet;
  readonly catalogue: ExecutionCatalogue;
  readonly at: string;
  /**
   * The Specification's agent notes as stored, read in the same `serialize` section when the
   * operation may end its run `terminal completed` ({@link readCompletionNotes}): the completion guard
   * ({@link completionHold}) folds them against the planned Tasks. A completion without them fails
   * closed (`WORKFLOW_STATE_CORRUPT`), never completes unchecked.
   */
  readonly completionNotes?: AgentNoteFiles;
}

/** Whether a transition's target ends the Specification's run `completed`. */
export const completes = (target: { readonly kind: string; readonly outcome?: string }): boolean =>
  target.kind === 'terminal' && target.outcome === 'completed';

/**
 * Whether an operation on `run` may end it `terminal completed`: a transition of the step it is at
 * completes it, or it enters a wait step (or `also`, a return's target, is one) that does. Only a wait
 * step settles in the change that enters it, so a work step behind one is never followed.
 */
function mayComplete(
  definition: WorkflowDefinition,
  run: WorkflowRun,
  also: readonly string[],
): boolean {
  const { position } = run;
  const visited = new Set<string>();
  const waiting = [...also];
  const completing = (id: string) =>
    (findStep(definition, id)?.transitions ?? []).some(({ target }) => {
      if (target.kind === 'step') {
        waiting.push(target.step);
      }

      return completes(target);
    });
  if (
    position.state !== 'terminal' &&
    position.state !== 'not-started' &&
    completing(position.step)
  ) {
    return true;
  }

  for (let id = waiting.pop(); id !== undefined; id = waiting.pop()) {
    if (!visited.has(id) && findStep(definition, id)?.kind === 'wait') {
      visited.add(id);
      if (completing(id)) {
        return true;
      }
    }
  }

  return false;
}

/**
 * The Specification's notes for {@link AdvanceContext.completionNotes}: read (inside the caller's
 * `serialize` section) only when an operation on `snapshot` may end the Specification's run
 * `terminal completed` (`also`: a return's target step), so other operations never read them. A file
 * that does not read back holds the completion ({@link completionHold}), not the operation.
 */
export async function readCompletionNotes(
  store: Pick<WorkflowStore, 'readNotes'>,
  catalogue: ExecutionCatalogue,
  snapshot: ExecutionSnapshot,
  also: readonly string[] = [],
): Promise<AgentNoteFiles | undefined> {
  const run = snapshot.specification?.value.run;
  if (run === undefined || run.position.state === 'terminal') {
    return undefined;
  }

  const definition = pinnedDefinitionIfUnchanged(catalogue, run);

  return definition !== undefined && mayComplete(definition, run, also)
    ? store.readNotes(snapshot.specId)
    : undefined;
}

/** What holds a completion of the Specification: the reason a wait stays, and the refusal of a finish. */
export interface CompletionHold {
  readonly reason: 'decisions-open' | 'notes-unreadable' | 'notes-open';
  readonly refusal: DecisionsOpenError | NotesUnreadableError | NotesOpenError;
}

/**
 * The notes that hold a completion of the planned state: open decision requests first (#328 S2), then
 * note files that do not read back (any of them may be a decision request), then the other open notes
 * nobody accounted for, unless the workflow allows them (`openNotesAtCompletion`). The notes of `context.completionNotes` are folded with the
 * Tasks as the working set leaves them (a cancelled Task reopens a request carried out as that Task).
 * Fails closed when they were not loaded.
 */
export function completionHold(context: AdvanceContext): CompletionHold | undefined {
  const { entries, unreadable } = plannedCompletionNotes(context);
  const decisions = openDecisionsOf(entries);
  if (decisions.length > 0) {
    return { reason: 'decisions-open', refusal: new DecisionsOpenError(decisions) };
  }

  if (unreadable.length > 0) {
    return { reason: 'notes-unreadable', refusal: new NotesUnreadableError(unreadable) };
  }

  const open = openNotesOf(entries);

  return open.length > 0 && !allowsOpenNotes(context)
    ? { reason: 'notes-open', refusal: new NotesOpenError(open) }
    : undefined;
}

/** Whether the Specification's pinned workflow lets its run complete with open notes. */
function allowsOpenNotes(context: AdvanceContext): boolean {
  const run = context.set.startedSpecification()?.run;
  const definition =
    run !== undefined ? pinnedDefinitionIfUnchanged(context.catalogue, run) : undefined;

  return definition?.annotations.openNotesAtCompletion === 'allow';
}

/**
 * How many notes the planned change leaves open in the Specification it completes: only a workflow
 * that allows it leaves any. `undefined` when it completes none or leaves none.
 */
export function notesLeftOpen(context: AdvanceContext): number | undefined {
  const position = context.set.startedSpecification()?.run.position;
  if (
    context.completionNotes === undefined ||
    position?.state !== 'terminal' ||
    position.outcome !== 'completed'
  ) {
    return undefined;
  }

  return openNotesOf(plannedCompletionNotes(context).entries).length || undefined;
}

/** The notes folded with the planned Tasks; fails closed when they were not read. */
function plannedCompletionNotes(context: AdvanceContext): CompletionNotes {
  if (context.completionNotes === undefined) {
    throw new WorkflowError(
      'WORKFLOW_STATE_CORRUPT',
      'Internal error: the Specification would complete, but its notes were not read; nothing was changed.',
    );
  }

  return completionNotesOf(
    context.completionNotes,
    noteTasksOf(context.set.base(), context.set.tasks()),
  );
}

/**
 * Refuse a Specification change that ends its run `terminal completed` while notes hold it
 * ({@link completionHold}: `WORKFLOW_DECISIONS_OPEN`, `WORKFLOW_STATE_CORRUPT`,
 * `WORKFLOW_NOTES_OPEN`), on the planned state. Asked after the open Tasks and before the exit gates, like
 * {@link assertNoOpenTasksAtCompletion}.
 */
export function assertNoNotesHoldCompletion(
  context: AdvanceContext,
  subject: WorkflowSubject,
  target: Parameters<typeof tasksOpenAtCompletion>[1],
): void {
  if (subject.kind !== 'specification' || !completes(target)) {
    return;
  }

  const hold = completionHold(context);
  if (hold !== undefined) {
    throw hold.refusal;
  }
}

/** Apply the declared Task effects of the transitions and returns a decision took. */
export function applyEffects(
  context: AdvanceContext,
  declared: readonly DeclaredEffect<SpecFlowAnnotations>[],
): void {
  for (const effect of declared) {
    const effects =
      effect.source === 'transition'
        ? effect.transition.annotations.effects
        : effect.entry.annotations.effects;
    for (const task of applyTaskEffects(context.set.tasks(), effects)) {
      context.set.setTask(task);
    }
  }
}

/**
 * What follows a `ready` or `terminal` run, from its last event: after a finished attempt, its
 * transition (and whether an agent finished it); after an owner return, an owner action. The Session
 * comes from the run's history (`sessionChoices`). The archetypes are the current ones. Pure.
 */
export function continuationOf(
  run: WorkflowRun,
  definition: WorkflowDefinition,
  catalogue: ExecutionCatalogue,
): ContinuationDecision {
  const position = run.position;
  if (position.state === 'terminal') {
    return { kind: 'none', reason: 'terminal' };
  }

  if (position.state !== 'ready') {
    throw new WorkflowError('WORKFLOW_POSITION_INVALID', 'No step is ready to start.');
  }

  const next = findStep(definition, position.step);
  if (!next) {
    throw new WorkflowError(
      'WORKFLOW_STATE_CORRUPT',
      `The run refers to an unknown step "${position.step}".`,
    );
  }

  const arrival = lastArrival(run, definition);
  const transition = arrival?.kind === 'transition' ? arrival.transition : undefined;

  return resolveContinuation({
    ...(transition ? { transition } : {}),
    next,
    archetypes: (id) => catalogue.archetype(id),
    agentFinished: arrival?.kind === 'transition' && arrival.finishedBy?.class === 'agent',
    run,
    definition,
  });
}

/**
 * Decide what follows the subject's decision. A transition into a wait step entered it (the core
 * does that, a wait step has no work); it completes as soon as every Task is closed, which can be
 * immediately. A wait step is never entered while a Task is still `draft` or on hold by its own
 * escalation: every Task must be approved or cancelled, and every escalation resolved, before
 * implementation is handed over, so that change is refused (`WORKFLOW_TASKS_UNDECIDED`). A Specification never ends
 * `terminal completed` while a Task is open (`tasksOpenAtCompletion`, `WORKFLOW_TASKS_OPEN`), in any
 * workflow, with or without a wait step. Both rules judge the state the change would produce (after
 * the finish's `tasks`, `taskDecisions` and the transition's effects), before anything is written.
 */
export function advance(
  context: AdvanceContext,
  subject: WorkflowSubject,
  definition: WorkflowDefinition,
  intent: WorkflowIntent,
): ContinuationDecision {
  if (intent.kind === 'terminal') {
    assertNoOpenTasksAtCompletion(context, subject, intent);
    assertNoNotesHoldCompletion(context, subject, intent);
  }

  if (intent.kind === 'await-event') {
    assertTasksDecided(context, intent.step);

    return settleWait(context) ?? { kind: 'none', reason: 'waiting-for-tasks' };
  }

  return continuationOf(context.set.run(subject), definition, context.catalogue);
}

/**
 * Refuse a Specification change that ends its run `terminal completed` while Tasks are open
 * (`tasksOpenAtCompletion`, `WORKFLOW_TASKS_OPEN`), on the planned state of the working set.
 * `advance` asks it for every decision; a finish asks it first, so it wins over the exit gates.
 */
export function assertNoOpenTasksAtCompletion(
  context: AdvanceContext,
  subject: WorkflowSubject,
  target: Parameters<typeof tasksOpenAtCompletion>[1],
): void {
  const open = tasksOpenAtCompletion(
    subject,
    target,
    context.set.tasks(),
    context.set.brokenTasks(),
  );
  if (open.length > 0) {
    throw new TasksOpenError(open);
  }
}

const escalatedTasks = (tasks: readonly ExecutionTask[]) =>
  tasks.filter(isTaskEscalated).sort((left, right) => (left.taskId < right.taskId ? -1 : 1));

export function waitRecoveryBlockers(
  tasks: readonly ExecutionTask[],
  broken: readonly string[],
): string[] {
  return [
    ...broken,
    ...tasks
      .filter((task) => !isTaskClosed(task) || isTaskEscalated(task))
      .map((task) => task.taskId),
  ].sort();
}

export function waitCompletionTransition(definition: WorkflowDefinition, stepId: string) {
  const step = findStep(definition, stepId);

  return step?.kind === 'wait'
    ? step.transitions.find((transition) => transition.on === 'tasks-finished')
    : undefined;
}

/**
 * Refuse a change that enters the wait step `step` while a Task is undecided (`undecidedTasks`,
 * `WORKFLOW_TASKS_UNDECIDED`), on the state the change would produce, before anything is written.
 */
function assertTasksDecided(context: AdvanceContext, step: string): void {
  const undecided = undecidedTasks(context.set.tasks());
  if (undecided.length > 0) {
    throw new TasksUndecidedError(step, undecided);
  }
}

/** The wait step a transition of `subject` enters; `undefined` when it enters none. */
export function enteredWaitStep(
  definition: WorkflowDefinition,
  subject: { readonly kind: WorkflowSubject['kind'] },
  target: { readonly kind: 'step'; readonly step: string } | { readonly kind: 'terminal' },
): string | undefined {
  return subject.kind === 'specification' &&
    target.kind === 'step' &&
    findStep(definition, target.step)?.kind === 'wait'
    ? target.step
    : undefined;
}

/**
 * The wait-entry rule of a finish, asked with the open Tasks of a completion before the exit gates
 * (no gate would help). `advance` asks it for every decision, also a return's.
 */
export function assertTasksDecidedAtWaitEntry(
  context: AdvanceContext,
  subject: WorkflowSubject,
  definition: WorkflowDefinition,
  target: Parameters<typeof enteredWaitStep>[2],
): void {
  const step = enteredWaitStep(definition, subject, target);
  if (step !== undefined) {
    assertTasksDecided(context, step);
  }
}

/**
 * The handoff of a `task-escalated` transition: the escalated Tasks by id. Each Task's feedback is
 * in its status change, which the next step sees in its context; the text stays far below the
 * stored feedback limit.
 */
function escalationFeedback(escalated: readonly ExecutionTask[]): string {
  return `Escalated Tasks: ${escalated.map((task) => task.taskId).join(', ')}. Each Task's escalation feedback is in its status change.`;
}

/** Record the wait step's completion and decide what follows. */
function completeWait(
  context: AdvanceContext,
  subject: WorkflowSubject,
  definition: WorkflowDefinition,
  decision: Decision,
): ContinuationDecision {
  context.set.setRun(subject, decision.nextRun);
  applyEffects(context, decision.declaredEffects);

  return advance(context, subject, definition, decision.intent);
}

/**
 * What a Specification active on its wait step needs: escalated Tasks give `task-escalated` (all of
 * them, in id order), otherwise Tasks that can no longer progress (broken Tasks included) give
 * `tasks-stuck`; else it waits. Explicit recovery of a wait with closed Tasks is projected separately.
 */
export function waitDecision(
  step: string,
  tasks: readonly ExecutionTask[],
  broken: readonly string[],
): ContinuationDecision {
  const escalated = escalatedTasks(tasks);
  if (escalated.length > 0) {
    return {
      kind: 'attention',
      step,
      reason: 'task-escalated',
      taskIds: escalated.map((task) => task.taskId),
    };
  }

  if (!tasksStuck(tasks, broken)) {
    return { kind: 'none', reason: 'waiting-for-tasks' };
  }

  const blocking = blockingTasks(tasks, broken);

  return {
    kind: 'attention',
    step,
    reason: 'tasks-stuck',
    taskIds: blocking.map((task) => task.taskId),
    blocking,
  };
}

/**
 * Settle the Specification's active wait step with a Task event. A Task escalated (on hold by its
 * own escalation) is the event `task-escalated`, with the escalated Tasks named in the handoff;
 * otherwise every Task closed (terminal or cancelled, also when there is no Task; a broken Task is
 * never closed) is the event `tasks-finished`. Returns the Specification's decision, or `undefined`
 * when the Specification is not waiting.
 *
 * It runs inside a Task's finish or a Task status change, and when the wait is entered (never
 * with an escalated Task: `advance` refuses that). A Specification without a run (Tasks run without
 * one) is left alone, and so is one that is not active on its wait step (for example one returned
 * to its breakdown): it cannot enter the wait step again until the escalation is resolved. So is one
 * whose definition is not available: the Task's
 * change succeeds and the next Specification operation fails with `WORKFLOW_DEFINITION_CHANGED`.
 * While Tasks are open, see {@link waitDecision}.
 */
export function settleWait(context: AdvanceContext): ContinuationDecision | undefined {
  const specification = context.set.startedSpecification();
  if (!specification) {
    return undefined;
  }

  const subject: WorkflowSubject = { kind: 'specification', specId: specification.specId };
  const run = context.set.run(subject);
  const position = run.position;
  if (position.state !== 'active') {
    return undefined;
  }

  const definition = pinnedDefinitionIfUnchanged(context.catalogue, run);
  if (!definition || findStep(definition, position.step)?.kind !== 'wait') {
    return undefined;
  }

  const tasks = context.set.tasks();
  const broken = context.set.brokenTasks();
  const escalated = escalatedTasks(tasks);
  if (escalated.length > 0) {
    const decision = decide(definition, run, {
      kind: 'event',
      at: context.at,
      name: 'task-escalated',
      feedback: escalationFeedback(escalated),
    });
    // A wait step that declares no `task-escalated` transition keeps waiting with attention.
    if (decision.declaredEffects.length > 0) {
      return completeWait(context, subject, definition, decision);
    }
  }

  if (!allTasksClosed(tasks, broken)) {
    return waitDecision(position.step, tasks, broken);
  }

  // Open decision requests (#328 S2) and notes hold a wait that would complete the
  // Specification: it stays on the wait step, and the Task operation that closed the last Task
  // succeeds. `reevaluate-wait` settles it once they are settled.
  const finished = waitCompletionTransition(definition, position.step);
  const hold =
    finished !== undefined && completes(finished.target) ? completionHold(context) : undefined;
  if (hold !== undefined) {
    return { kind: 'none', reason: hold.reason };
  }

  const decision = decide(definition, run, {
    kind: 'event',
    at: context.at,
    name: 'tasks-finished',
  });
  if (decision.declaredEffects.length === 0) {
    throw new WorkflowError(
      'WORKFLOW_STATE_CORRUPT',
      'The wait step has no tasks-finished transition.',
    );
  }

  return completeWait(context, subject, definition, decision);
}
