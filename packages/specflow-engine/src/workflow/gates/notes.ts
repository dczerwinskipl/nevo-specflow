import type { AgentNoteEntry } from '@nevo/specflow-contracts/documents';

import type { NotesGate } from '../definitions/model';
import { noteTasksOf } from '../notes/read';
import { eventsByNote, foldAgentNote } from '../notes/state';
import type { ExecutionTask } from '../state/model';
import type { ExecutionSnapshot, WorkflowStore } from '../state/store';
import { labelOf, type GateNote, type NotesGateStatus } from './evaluate';

/**
 * A `notes` gate (`NotesGate`): no effectively open agent note of the Specification in its scope.
 * Pure over the notes' folded state ({@link evaluateNotesGate}); the caller folds them in the state
 * the check is about: the state now for an inspection or a start, the state after the planned change
 * for a finish (its cancelled drafts and its Task's ended run decide a derived reopen or a target
 * fallback, ADR 0032). Every note is judged, never a brief's shortened list.
 */

/** Open notes an unsatisfied `notes` gate names (oldest first); the rest are counted. */
export const GATE_NOTES_LISTED = 20;

/**
 * The notes a `notes` gate judges: every note of the Specification with its state, folded with the
 * Tasks of the state the check is about.
 */
export interface GateNotes {
  entries(): Promise<readonly AgentNoteEntry[]>;
}

/**
 * The notes of `snapshot`'s Specification as a `notes` gate judges them: folded with its Tasks, or,
 * with `planned`, with the Tasks as a planned change leaves them (`noteTasksOf`). Read on first use.
 */
export function gateNotesOf(
  store: Pick<WorkflowStore, 'readNotes'>,
  snapshot: ExecutionSnapshot,
  planned?: readonly ExecutionTask[],
): GateNotes {
  return {
    entries: async () => {
      const { notes, events } = await store.readNotes(snapshot.specId);
      const grouped = eventsByNote(events);
      const tasks = noteTasksOf(snapshot, planned);

      return notes.map((note) => foldAgentNote(note, grouped.get(note.id) ?? [], tasks));
    },
  };
}

/**
 * Whether an open note counts for `notes` gates at all. Every agent note does now; the one place a
 * later kind of note that a gate must not wait for (a decision request, #374 design B) is left out.
 */
export function countsForNotesGates(_entry: AgentNoteEntry): boolean {
  return true;
}

/** Whether an open note is in a `notes` gate's scope: about the whole Specification, or any (`all`). */
function inScope(gate: NotesGate, entry: AgentNoteEntry): boolean {
  return (
    entry.state.status === 'open' &&
    countsForNotesGates(entry) &&
    (gate.scope === 'all' || entry.state.target.taskId === undefined)
  );
}

function gateNoteOf(entry: AgentNoteEntry): GateNote {
  const { note, state } = entry;

  return {
    noteId: note.id,
    kind: note.kind,
    title: note.title,
    ...(state.target.taskId !== undefined ? { taskId: state.target.taskId } : {}),
    ...(state.fallback !== undefined ? { fallback: state.fallback } : {}),
  };
}

/**
 * A `notes` gate over every note of its Specification (oldest first): satisfied when none in its
 * scope is effectively open; otherwise it counts them and names the oldest {@link GATE_NOTES_LISTED}.
 */
export function evaluateNotesGate(
  gate: NotesGate,
  specId: string,
  entries: readonly AgentNoteEntry[],
): NotesGateStatus {
  const base = {
    id: gate.id,
    type: 'notes' as const,
    label: labelOf(gate),
    labelDeclared: gate.label !== undefined,
    noteScope: gate.scope,
    scope: { kind: 'specification' as const, specId },
  };
  const open = entries.filter((entry) => inScope(gate, entry));
  if (open.length === 0) {
    return { ...base, status: 'satisfied' };
  }

  return {
    ...base,
    status: 'unsatisfied',
    openCount: open.length,
    notes: open.slice(0, GATE_NOTES_LISTED).map(gateNoteOf),
  };
}
