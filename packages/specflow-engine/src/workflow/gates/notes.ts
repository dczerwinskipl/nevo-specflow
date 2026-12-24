import type { AgentNoteEntry } from '@nevo/specflow-contracts/documents';

import type { NotesGate } from '../definitions/model';
import type { ExecutionTask } from '../state/model';
import { completionNotesOf, type CompletionNotes } from '../state/completion-notes';
import { noteTasksOf } from '../state/note-fold';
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
 * Tasks of the state the check is about, and the note files that do not read back.
 */
export interface GateNotes {
  read(): Promise<CompletionNotes>;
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
    read: async () =>
      completionNotesOf(await store.readNotes(snapshot.specId), noteTasksOf(snapshot, planned)),
  };
}

/**
 * Whether an open note counts for `notes` gates at all: every agent note except a decision request
 * (#328 S2), in either phase. An agent may not resolve or reject a request that waits for the owner,
 * so a gate waiting for it would hold the agent's step; the completion guard (`WORKFLOW_DECISIONS_OPEN`)
 * and the Specification's attention cover decision requests instead.
 */
export function countsForNotesGates(entry: AgentNoteEntry): boolean {
  return entry.state.decision === undefined;
}

/**
 * Whether an open note is in a `notes` gate's scope: about the whole Specification, or any (`all`).
 * A note resolved by creating or updating a Task is handled for a gate while that Task works (the
 * Task itself is what completion waits for). One the owner postponed for later in the Specification
 * waits only for `all`, until it is due.
 */
function inScope(gate: NotesGate, entry: AgentNoteEntry): boolean {
  const { state } = entry;

  return (
    state.status === 'open' &&
    countsForNotesGates(entry) &&
    state.plan?.by !== 'resolution' &&
    (gate.scope === 'all' ||
      (state.target.taskId === undefined &&
        (state.postponed === undefined || state.postponed.due === true)))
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
 * A note file that does not read back may be such a note, so it never passes one (`unreadable`).
 */
export function evaluateNotesGate(
  gate: NotesGate,
  specId: string,
  { entries, unreadable }: CompletionNotes,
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
  if (open.length === 0 && unreadable.length === 0) {
    return { ...base, status: 'satisfied' };
  }

  return {
    ...base,
    status: 'unsatisfied',
    openCount: open.length,
    notes: open.slice(0, GATE_NOTES_LISTED).map(gateNoteOf),
    ...(unreadable.length > 0 ? { unreadable: unreadable.map(({ path }) => path) } : {}),
  };
}
