import {
  AGENT_NOTE_TASK_RESOLUTIONS,
  type AgentNote,
  type AgentNoteEvent,
  type AgentNoteStatus,
} from '@nevo/specflow-contracts/documents';
import type { AgentNoteEntry, AgentNoteState } from '@nevo/specflow-contracts/documents';

import type { TaskStatus } from '../../tasks/resource/model';
import { WorkflowError } from '../errors';
import { taskPosition, type ExecutionTask } from './model';
import type { ExecutionSnapshot } from './store';

/**
 * The read model of a note's lifecycle (ADR 0032): a pure fold of its create-only events into its
 * state. Nothing here reads or writes a file.
 *
 * - Events form a history by `previous` (the head the change saw) and `supersedes` (the other heads
 *   of a forked history the change joined). The heads are the events no other event names.
 * - Each event's recorded state follows from its parents: `resolve` → `done`, `reject` →
 *   `rejected`, `reopen` → `open`, `retarget` → the new target, the status unchanged. A note with no
 *   event is `open` about its own `target` (notes stored before the lifecycle read unchanged).
 * - A fork (two heads, from changes made in two checkouts and merged) is never decided by time. The
 *   heads agree only when their status, resolution and its Task are all equal: then that outcome
 *   holds (one of the agreeing events decides it, so a derived reopen still works); otherwise the
 *   note is `open` with no deciding event. The same holds when a change joins the heads, so a
 *   retarget never restores `done`/`rejected` from a conflict. The target is the heads' common one,
 *   else the whole Specification; `diverged` names the heads while they are not joined.
 * - Effective status: a `done` note resolved `task-created`/`task-updated` reads `open` again while
 *   that Task is not registered or is cancelled (`reopened`), derived at read and never written.
 * - Effective target: an effectively open note (a derived reopen included) whose target Task is not
 *   registered, is cancelled or whose run ended is about the whole Specification (`fallback`, the
 *   recorded target kept there), derived at read and never written, so it reaches Specification
 *   steps and `notes` gates instead of nobody.
 */

/**
 * The registered Tasks of the Specification with their status and current title; a Task not in it
 * is not registered.
 */
export type AgentNoteTasks = ReadonlyMap<
  string,
  {
    readonly status: TaskStatus;
    readonly title: string;
    /** The Task's run ended (`terminal`): it takes no more work. */
    readonly finished: boolean;
  }
>;

interface RecordedState {
  readonly status: AgentNoteStatus;
  readonly target: { readonly taskId?: string };
  /** The event that set the status (for states that agree, one of their events). */
  readonly statusEventId?: string;
  /**
   * What the outcome is, for comparing heads: the status, and for a resolution its kind and Task.
   * Two states agree only when this is equal.
   */
  readonly outcome: string;
}

const OPEN: Pick<RecordedState, 'status' | 'outcome'> = { status: 'open', outcome: 'open' };

/** Oldest first, then by id: the order a note's history is shown in. */
export function byEventTime(left: AgentNoteEvent, right: AgentNoteEvent): number {
  return left.at === right.at ? left.id.localeCompare(right.id) : left.at < right.at ? -1 : 1;
}

/** The events of each note, by note id. */
export function eventsByNote(
  events: readonly AgentNoteEvent[],
): ReadonlyMap<string, readonly AgentNoteEvent[]> {
  const grouped = new Map<string, AgentNoteEvent[]>();
  for (const event of events) {
    const list = grouped.get(event.noteId) ?? [];
    list.push(event);
    grouped.set(event.noteId, list);
  }

  return grouped;
}

const parentsOf = (event: AgentNoteEvent): string[] => [
  ...(event.previous !== null ? [event.previous] : []),
  ...(event.supersedes ?? []),
];

/**
 * The heads of a note's history, oldest first (the last one is the note's revision): the events no
 * other event of the note names as its `previous` or in `supersedes`. A parent that is not among the
 * events (a history merged in part) is ignored.
 */
export function noteHeads(events: readonly AgentNoteEvent[]): readonly AgentNoteEvent[] {
  const named = new Set(events.flatMap(parentsOf));

  return events.filter((event) => !named.has(event.id)).sort(byEventTime);
}

function combined(states: readonly RecordedState[], base: RecordedState): RecordedState {
  const [first, ...rest] = states;
  if (first === undefined) {
    return base;
  }

  const agree = rest.every((state) => state.outcome === first.outcome);
  const sameTarget = rest.every((state) => state.target.taskId === first.target.taskId);
  const target = sameTarget ? first.target : {};
  if (!agree) {
    // An unresolved conflict of outcomes: open, decided by no event.
    return { ...OPEN, target };
  }

  // Agreeing states decide alike; the lowest event id stands for them, whatever their order.
  const [statusEventId] = states
    .flatMap((state) => (state.statusEventId !== undefined ? [state.statusEventId] : []))
    .sort();

  return {
    status: first.status,
    outcome: first.outcome,
    target,
    ...(statusEventId !== undefined ? { statusEventId } : {}),
  };
}

function applied(event: AgentNoteEvent, prior: RecordedState): RecordedState {
  const change = event.change;
  switch (change.kind) {
    case 'resolve':
      return {
        status: 'done',
        outcome: `done:${change.resolution}:${change.taskId ?? ''}`,
        target: prior.target,
        statusEventId: event.id,
      };
    case 'reject':
      return {
        status: 'rejected',
        outcome: 'rejected',
        target: prior.target,
        statusEventId: event.id,
      };
    case 'reopen':
      return { ...OPEN, target: prior.target, statusEventId: event.id };
    case 'retarget':
      // Keeps the status and the event that decided it: never restores or loses an outcome.
      return {
        ...prior,
        target: change.targetTaskId === null ? {} : { taskId: change.targetTaskId },
      };
  }
}

function corrupt(note: AgentNote): never {
  throw new WorkflowError(
    'WORKFLOW_STATE_CORRUPT',
    `The history of the agent note "${note.id}" is not valid (a change names itself as its own predecessor).`,
  );
}

/** The recorded state after each event, computed once per event; a cycle fails closed. */
function recordedStates(
  note: AgentNote,
  events: readonly AgentNoteEvent[],
): (event: AgentNoteEvent) => RecordedState {
  const byId = new Map(events.map((event) => [event.id, event]));
  const base: RecordedState = { ...OPEN, target: note.target };
  const done = new Map<string, RecordedState>();
  const visiting = new Set<string>();

  const stateOf = (event: AgentNoteEvent): RecordedState => {
    const known = done.get(event.id);
    if (known !== undefined) {
      return known;
    }

    if (visiting.has(event.id)) {
      corrupt(note);
    }

    visiting.add(event.id);
    const parents = parentsOf(event).flatMap((id) => {
      const parent = byId.get(id);

      return parent === undefined ? [] : [stateOf(parent)];
    });
    const state = applied(event, combined(parents, base));
    visiting.delete(event.id);
    done.set(event.id, state);

    return state;
  };

  return stateOf;
}

/**
 * Whether a note's effective state depends on its Specification's Tasks: it has a resolution naming
 * a Task (derived reopen) or it is, or was, about a Task (effective target fallback).
 */
export function needsTaskStatuses(note: AgentNote, events: readonly AgentNoteEvent[]): boolean {
  return (
    note.target.taskId !== undefined ||
    events.some(
      (event) =>
        (event.change.kind === 'resolve' &&
          AGENT_NOTE_TASK_RESOLUTIONS.includes(event.change.resolution)) ||
        (event.change.kind === 'retarget' && event.change.targetTaskId !== null),
    )
  );
}

/** A fallback reason as the rest of a sentence about its Task ("…, which was cancelled"). */
export const FALLBACK_WORDS = {
  'task-removed': 'was removed',
  'task-cancelled': 'was cancelled',
  'task-finished': 'has finished',
} as const;

/**
 * Why a Task will not handle a note about it: not registered, cancelled, or its run finished
 * (`undefined`: it still will). A note is never added or moved to such a Task (#374).
 */
export function notHandledBy(
  task: (AgentNoteTasks extends ReadonlyMap<string, infer T> ? T : never) | undefined,
): string | undefined {
  if (task === undefined) {
    return 'is not a Task of the Specification';
  }

  return task.status === 'cancelled' ? 'was cancelled' : task.finished ? 'has finished' : undefined;
}

/** Why an open note about `taskId` is effectively about the whole Specification, if it is. */
function fallbackOf(taskId: string, tasks: AgentNoteTasks): AgentNoteState['fallback'] {
  const task = tasks.get(taskId);
  if (task === undefined) {
    return { reason: 'task-removed', taskId };
  }

  if (task.status === 'cancelled' || task.finished) {
    return {
      reason: task.status === 'cancelled' ? 'task-cancelled' : 'task-finished',
      taskId,
      taskTitle: task.title,
    };
  }

  return undefined;
}

/**
 * A note with its state and history. `events` are the note's own events (others are ignored);
 * `tasks` the Specification's Tasks, needed only when {@link needsTaskStatuses} says so (without
 * them neither a derived reopen nor a target fallback is possible, so the caller passes them then).
 */
export function foldAgentNote(
  note: AgentNote,
  events: readonly AgentNoteEvent[],
  tasks?: AgentNoteTasks,
): AgentNoteEntry {
  const own = events.filter((event) => event.noteId === note.id).sort(byEventTime);
  const heads = noteHeads(own);
  if (own.length > 0 && heads.length === 0) {
    corrupt(note);
  }

  const stateOf = recordedStates(note, own);
  const headStates = heads.map(stateOf);
  const recorded = combined(headStates, { ...OPEN, target: note.target });
  const byId = new Map(own.map((event) => [event.id, event]));
  const last = own.at(-1);
  let status = recorded.status;
  let reopened: AgentNoteState['reopened'];
  const decided =
    recorded.statusEventId !== undefined ? byId.get(recorded.statusEventId) : undefined;
  const change = decided?.change;
  if (
    recorded.status === 'done' &&
    tasks !== undefined &&
    change?.kind === 'resolve' &&
    change.taskId !== undefined
  ) {
    const task = tasks.get(change.taskId);
    if (task === undefined || task.status === 'cancelled') {
      // The current title while the Task is registered, else the one the resolution stored.
      const taskTitle = task?.title ?? change.taskTitle;
      status = 'open';
      reopened = {
        reason: task === undefined ? 'task-removed' : 'task-cancelled',
        taskId: change.taskId,
        ...(taskTitle !== undefined ? { taskTitle } : {}),
      };
    }
  }

  // Only open work falls back: a handled note keeps the target it was handled about.
  const fallback =
    status === 'open' && tasks !== undefined && recorded.target.taskId !== undefined
      ? fallbackOf(recorded.target.taskId, tasks)
      : undefined;
  const state: AgentNoteState = {
    status,
    storedStatus: recorded.status,
    target: fallback !== undefined ? {} : recorded.target,
    revision: heads.at(-1)?.id ?? note.id,
    changedAt: last?.at ?? note.createdAt,
    ...(recorded.statusEventId !== undefined ? { statusEventId: recorded.statusEventId } : {}),
    ...(reopened !== undefined ? { reopened } : {}),
    ...(fallback !== undefined ? { fallback } : {}),
    ...(heads.length > 1
      ? {
          diverged: {
            heads: heads.map((head, index) => ({
              eventId: head.id,
              status: headStates[index]!.status,
              target: headStates[index]!.target,
            })),
          },
        }
      : {}),
  };

  return { note, state, events: own };
}

/**
 * The registered Tasks of a snapshot with their status, title and whether their run ended. `planned`
 * replaces them with the Tasks as a planned change leaves them (a finish's cancelled drafts, its
 * own Task's ended run), so a check judges the notes in the state after the change.
 */
export function noteTasksOf(
  snapshot: ExecutionSnapshot,
  planned: readonly ExecutionTask[] = [],
): AgentNoteTasks {
  const manifests = new Map(snapshot.manifests.map((entry) => [entry.value.id, entry.value]));
  const ended = new Set(
    snapshot.runs
      .filter((entry) => entry.value.run.position.state === 'terminal')
      .map((entry) => entry.value.taskId),
  );
  const tasks = new Map(
    (snapshot.index?.value.tasks ?? []).flatMap(({ id }) => {
      const manifest = manifests.get(id);

      return manifest === undefined
        ? []
        : [
            [
              id,
              { status: manifest.status, title: manifest.title, finished: ended.has(id) },
            ] as const,
          ];
    }),
  );
  for (const task of planned) {
    tasks.set(task.taskId, {
      status: task.status,
      title: task.title,
      finished: taskPosition(task).state === 'terminal',
    });
  }

  return tasks;
}
