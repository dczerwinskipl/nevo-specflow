import { isDecisionEventChange, type AgentNoteEntry } from '@nevo/specflow-contracts/documents';

import { WorkflowError } from '../errors';
import { eventsByNote, foldAgentNote, isDecisionRequest, type AgentNoteTasks } from './note-fold';
import type { AgentNoteFiles } from './store';

/**
 * Decision requests (#328 S2) as the completion guard reads them: an agent note escalated to the
 * owner (`escalate`) or decided by them (`decide`). While one is effectively open, in either phase
 * (waiting for the owner, or decided and not carried out yet, a derived reopen and a forked history
 * included), the Specification never ends `terminal completed` (`WORKFLOW_DECISIONS_OPEN`, next to
 * `WORKFLOW_TASKS_OPEN`). Settled ones (done, rejected) never block, nor do ordinary notes. Pure.
 */

/** An open decision request a completion waits for. */
export interface OpenDecision {
  readonly noteId: string;
  readonly title: string;
  readonly phase: 'awaiting-owner' | 'awaiting-execution';
}

/**
 * The decision requests of a Specification's notes, folded with `tasks` (the Tasks of the state the
 * check is about: a planned change's cancelled Task reopens a request carried out as that Task).
 * Oldest first. Notes that are not decision requests are not folded.
 */
export function decisionEntriesOf(
  files: AgentNoteFiles,
  tasks: AgentNoteTasks,
): readonly AgentNoteEntry[] {
  const grouped = eventsByNote(files.events);

  return files.notes.flatMap((note) => {
    const own = grouped.get(note.id) ?? [];

    return isDecisionRequest(own) ? [foldAgentNote(note, own, tasks)] : [];
  });
}

/**
 * Refuse decision requests read for the completion guard when an event in the decision vocabulary
 * names a note whose file is missing (`WORKFLOW_STATE_CORRUPT`): the request cannot be folded, so
 * the guard fails closed, as for a note that does not read back. Read-only projections (attention)
 * do not call this: they leave such an event out.
 */
export function assertDecisionRequestsWhole(files: AgentNoteFiles): void {
  const noteIds = new Set(files.notes.map((note) => note.id));
  const orphan = files.events.find(
    (event) => isDecisionEventChange(event.change) && !noteIds.has(event.noteId),
  );
  if (orphan !== undefined) {
    throw new WorkflowError(
      'WORKFLOW_STATE_CORRUPT',
      `The decision event "${orphan.id}" names the agent note "${orphan.noteId}", whose file is missing; the Specification cannot complete until the note is restored or the event removed. Nothing was changed.`,
    );
  }
}

/**
 * The open decision requests of folded entries (oldest first), in the order every surface lists
 * them: the ones waiting for the owner first, then the ones not carried out yet.
 */
export function openDecisionsOf(entries: readonly AgentNoteEntry[]): OpenDecision[] {
  const open = entries.flatMap((entry): OpenDecision[] => {
    const phase = entry.state.decision?.phase;

    return entry.state.status === 'open' && phase !== undefined
      ? [{ noteId: entry.note.id, title: entry.note.title, phase }]
      : [];
  });

  return [
    ...open.filter((decision) => decision.phase === 'awaiting-owner'),
    ...open.filter((decision) => decision.phase === 'awaiting-execution'),
  ];
}

/**
 * When the owner answered the decision requests about each escalated Task (`heldTasks`), by Task id:
 * the time of the latest decision, or of the change that settled a request without one. A Task with a request that still waits for the owner
 * is left out.
 */
export function heldTasksAnsweredAt(
  entries: readonly AgentNoteEntry[],
): ReadonlyMap<string, string> {
  const answered = new Map<string, string>();
  const waiting = new Set<string>();
  for (const { state, events } of entries) {
    const at =
      state.decision?.current?.at ??
      (state.status !== 'open'
        ? events.find((event) => event.id === state.statusEventId)?.at
        : undefined);
    for (const { taskId } of state.decision?.heldTasks ?? []) {
      const latest = answered.get(taskId);
      if (at === undefined) {
        waiting.add(taskId);
      } else if (latest === undefined || Date.parse(at) > Date.parse(latest)) {
        answered.set(taskId, at);
      }
    }
  }

  return new Map([...answered].filter(([taskId]) => !waiting.has(taskId)));
}

/** At most this many open decision requests are named in a refusal's message (all are in `openDecisions`). */
const NAMED_IN_MESSAGE = 5;

/**
 * `WORKFLOW_DECISIONS_OPEN`: a Specification transition to `terminal completed` refused while
 * decision requests are open; `openDecisions` names every one of them.
 */
export class DecisionsOpenError extends WorkflowError {
  readonly openDecisions: readonly OpenDecision[];

  constructor(open: readonly OpenDecision[]) {
    const named = open
      .slice(0, NAMED_IN_MESSAGE)
      .map(
        (decision) =>
          `"${decision.title}" (${decision.phase === 'awaiting-owner' ? 'waits for the owner' : 'decided, not carried out yet'})`,
      )
      .join(', ');
    const more =
      open.length > NAMED_IN_MESSAGE ? ` and ${String(open.length - NAMED_IN_MESSAGE)} more` : '';
    super(
      'WORKFLOW_DECISIONS_OPEN',
      `The Specification cannot complete while decision requests are open: ${named}${more}. The owner decides each one (or rejects it), and an agent carries out the decision and resolves it; or return the Specification to an earlier step.`,
    );
    this.openDecisions = open;
  }
}
