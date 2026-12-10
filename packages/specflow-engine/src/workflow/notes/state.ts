import {
  AGENT_NOTE_TASK_RESOLUTIONS,
  type AgentNote,
  type AgentNoteEvent,
  type AgentNoteStatus,
} from '@nevo/specflow-contracts/documents';
import type { AgentNoteEntry, AgentNoteState } from '@nevo/specflow-contracts/documents';

import type { TaskStatus } from '../../tasks/resource/model';
import { WorkflowError } from '../errors';

/**
 * The read model of a note's lifecycle (ADR 0032): a pure fold of its create-only events into its
 * state. Nothing here reads or writes a file.
 *
 * - Events form a history by `previous` (the head the change saw) and `supersedes` (the other heads
 *   of a forked history the change joined). The heads are the events no other event names.
 * - Each event's recorded state follows from its parents: `resolve` → `done`, `reject` →
 *   `rejected`, `reopen` → `open`, `retarget` → the new target, the status unchanged. A note with no
 *   event is `open` about its own `target` (notes stored before the lifecycle read unchanged).
 * - A fork (two heads, from changes made in two checkouts and merged) is never decided by time: the
 *   heads' common status and target hold; where they disagree the note is `open` (target: the whole
 *   Specification) until a change joins them, and `diverged` names the heads.
 * - Effective status: a `done` note resolved `task-created`/`task-updated` reads `open` again while
 *   that Task is not registered or is cancelled (`reopened`), derived at read and never written.
 */

/** The registered Tasks of the Specification with their status; a Task not in it is not registered. */
export type AgentNoteTaskStatuses = ReadonlyMap<string, TaskStatus>;

interface RecordedState {
  readonly status: AgentNoteStatus;
  readonly target: { readonly taskId?: string };
  /** The event that set the status, when exactly one did. */
  readonly statusEventId?: string;
}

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

  const status = rest.every((state) => state.status === first.status) ? first.status : 'open';
  const sameTarget = rest.every((state) => state.target.taskId === first.target.taskId);
  const statusEventId = rest.every((state) => state.statusEventId === first.statusEventId)
    ? first.statusEventId
    : undefined;

  return {
    status,
    target: sameTarget ? first.target : {},
    ...(statusEventId !== undefined ? { statusEventId } : {}),
  };
}

function applied(event: AgentNoteEvent, prior: RecordedState): RecordedState {
  const change = event.change;
  switch (change.kind) {
    case 'resolve':
      return { status: 'done', target: prior.target, statusEventId: event.id };
    case 'reject':
      return { status: 'rejected', target: prior.target, statusEventId: event.id };
    case 'reopen':
      return { status: 'open', target: prior.target, statusEventId: event.id };
    case 'retarget':
      return {
        status: prior.status,
        target: change.targetTaskId === null ? {} : { taskId: change.targetTaskId },
        ...(prior.statusEventId !== undefined ? { statusEventId: prior.statusEventId } : {}),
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
  const base: RecordedState = { status: 'open', target: note.target };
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

/** Whether a note's effective status depends on Task statuses (it has a resolution naming a Task). */
export function needsTaskStatuses(events: readonly AgentNoteEvent[]): boolean {
  return events.some(
    (event) =>
      event.change.kind === 'resolve' &&
      AGENT_NOTE_TASK_RESOLUTIONS.includes(event.change.resolution),
  );
}

/**
 * A note with its state and history. `events` are the note's own events (others are ignored);
 * `tasks` the Specification's Task statuses, needed only when {@link needsTaskStatuses} says so
 * (without them no derived reopen is possible, so the caller passes them then).
 */
export function foldAgentNote(
  note: AgentNote,
  events: readonly AgentNoteEvent[],
  tasks?: AgentNoteTaskStatuses,
): AgentNoteEntry {
  const own = events.filter((event) => event.noteId === note.id).sort(byEventTime);
  const heads = noteHeads(own);
  if (own.length > 0 && heads.length === 0) {
    corrupt(note);
  }

  const stateOf = recordedStates(note, own);
  const headStates = heads.map(stateOf);
  const recorded = combined(headStates, { status: 'open', target: note.target });
  const byId = new Map(own.map((event) => [event.id, event]));
  const last = own.at(-1);
  let status = recorded.status;
  let reopened: AgentNoteState['reopened'];
  if (recorded.status === 'done' && tasks !== undefined) {
    for (const head of headStates) {
      const decided = head.statusEventId !== undefined ? byId.get(head.statusEventId) : undefined;
      const change = decided?.change;
      if (change?.kind !== 'resolve' || change.taskId === undefined) {
        continue;
      }

      const taskStatus = tasks.get(change.taskId);
      if (taskStatus === undefined || taskStatus === 'cancelled') {
        status = 'open';
        reopened = {
          reason: taskStatus === undefined ? 'task-removed' : 'task-cancelled',
          taskId: change.taskId,
        };
        break;
      }
    }
  }

  const state: AgentNoteState = {
    status,
    storedStatus: recorded.status,
    target: recorded.target,
    revision: heads.at(-1)?.id ?? note.id,
    changedAt: last?.at ?? note.createdAt,
    ...(recorded.statusEventId !== undefined ? { statusEventId: recorded.statusEventId } : {}),
    ...(reopened !== undefined ? { reopened } : {}),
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
