import {
  isDecisionEventChange,
  type AgentNoteEntry,
  type AgentNoteEventChange,
} from '@nevo/specflow-contracts/documents';

import { WorkflowError } from '../errors';
import { eventsByNote, foldAgentNote, type AgentNoteTasks } from './note-fold';
import type { AgentNoteFiles } from './store';

/**
 * The notes a completion of the Specification waits for: open decision requests
 * (`decision-requests.ts`) and open notes the owner postponed for later in this Specification, due or
 * not. Notes postponed outside it, and every other open note, never hold a completion. Pure.
 */

/** Whether a change can make its note one a completion waits for: what the narrow read selects by. */
export const isCompletionEventChange = (change: AgentNoteEventChange): boolean =>
  isDecisionEventChange(change) || change.kind === 'postpone';

/**
 * The notes of `files` a completion may wait for, folded with `tasks` (the Tasks of the state the
 * check is about). Oldest first.
 */
export function completionEntriesOf(
  files: AgentNoteFiles,
  tasks: AgentNoteTasks,
): readonly AgentNoteEntry[] {
  const grouped = eventsByNote(files.events);

  return files.notes.flatMap((note) => {
    const own = grouped.get(note.id) ?? [];

    return own.some((event) => isCompletionEventChange(event.change))
      ? [foldAgentNote(note, own, tasks)]
      : [];
  });
}

/**
 * Refuse notes read for the completion guard when such a change names a note whose file is missing
 * (`WORKFLOW_STATE_CORRUPT`): the note cannot be folded, so the guard fails closed, as for a note that
 * does not read back. Read-only projections (attention) do not call this: they leave such an event out.
 */
export function assertCompletionNotesWhole(files: AgentNoteFiles): void {
  const noteIds = new Set(files.notes.map((note) => note.id));
  const orphan = files.events.find(
    (event) => isCompletionEventChange(event.change) && !noteIds.has(event.noteId),
  );
  if (orphan !== undefined) {
    throw new WorkflowError(
      'WORKFLOW_STATE_CORRUPT',
      `The ${isDecisionEventChange(orphan.change) ? 'decision event' : 'postponement'} "${orphan.id}" names the agent note "${orphan.noteId}", whose file is missing; the Specification cannot complete until the note is restored or the event removed. Nothing was changed.`,
    );
  }
}

/** An open note postponed for later that a completion waits for. */
export interface PostponedNote {
  readonly noteId: string;
  readonly title: string;
}

/** The open notes of folded entries the owner postponed for later in the Specification, oldest first. */
export const postponedNotesOf = (entries: readonly AgentNoteEntry[]): PostponedNote[] =>
  entries.flatMap(({ note, state }) =>
    state.status === 'open' && state.postponed?.until === 'later'
      ? [{ noteId: note.id, title: note.title }]
      : [],
  );

/** At most this many postponed notes are named in a refusal's message (all are in `postponedNotes`). */
const NAMED_IN_MESSAGE = 5;

/**
 * `WORKFLOW_NOTES_POSTPONED`: a Specification transition to `terminal completed` refused while notes
 * postponed for later are open; `postponedNotes` names every one of them.
 */
export class NotesPostponedError extends WorkflowError {
  readonly postponedNotes: readonly PostponedNote[];

  constructor(postponed: readonly PostponedNote[]) {
    const named = postponed
      .slice(0, NAMED_IN_MESSAGE)
      .map((note) => `"${note.title}"`)
      .join(', ');
    const more =
      postponed.length > NAMED_IN_MESSAGE
        ? ` and ${String(postponed.length - NAMED_IN_MESSAGE)} more`
        : '';
    super(
      'WORKFLOW_NOTES_POSTPONED',
      `The Specification cannot complete while notes postponed for later are open: ${named}${more}. The owner gives each one to a Task, resolves or rejects it, or postpones it outside the Specification.`,
    );
    this.postponedNotes = postponed;
  }
}
