import type { AgentNoteEntry } from '@nevo/specflow-contracts/documents';

import { WorkflowError } from '../errors';
import { unreadableNoteFilesCount, unreadableNoteFilesText } from './note-files';
import { eventsByNote, foldAgentNote, type AgentNoteTasks } from './note-fold';
import type { AgentNoteFiles, UnreadableNoteFile } from './store';

/**
 * The notes a completion of the Specification waits for: open decision requests
 * (`decision-requests.ts`) and note files that do not read back, always, and every other open note
 * nobody accounted for, unless the workflow allows it (`openNotesAtCompletion`). A note given to a
 * Task that still works waits for that Task, not for the completion. Closed notes and notes outside
 * the Specification never hold it. Pure.
 */

/** What the completion check and the Specification's attention know of its notes. */
export interface CompletionNotes {
  /** Every readable note, folded. */
  readonly entries: readonly AgentNoteEntry[];
  /** The note files that do not read back: what they say is unknown, so they hold the completion. */
  readonly unreadable: readonly UnreadableNoteFile[];
}

/** The notes of `files` folded with `tasks` (the Tasks of the state the check is about), oldest first. */
export function completionNotesOf(files: AgentNoteFiles, tasks: AgentNoteTasks): CompletionNotes {
  const grouped = eventsByNote(files.events);

  return {
    entries: files.notes.map((note) => foldAgentNote(note, grouped.get(note.id) ?? [], tasks)),
    unreadable: files.unreadable,
  };
}

/** A Specification transition to `terminal completed` refused while note files do not read back. */
export class NotesUnreadableError extends WorkflowError {
  constructor(files: readonly UnreadableNoteFile[]) {
    super(
      'WORKFLOW_STATE_CORRUPT',
      `The Specification cannot complete while ${unreadableNoteFilesCount(files)}: ${unreadableNoteFilesText(files)}. Restore or correct ${files.length === 1 ? 'the file' : 'the files'}; nothing was changed.`,
    );
  }
}

/** An open note a completion waits for. */
export interface OpenNote {
  readonly noteId: string;
  readonly title: string;
}

/**
 * The open notes of folded entries nobody accounted for, oldest first: postponed ones too. Decision
 * requests are not among them (`openDecisionsOf`).
 */
export const openNotesOf = (entries: readonly AgentNoteEntry[]): OpenNote[] =>
  entries.flatMap(({ note, state }) =>
    state.status === 'open' && state.decision === undefined && state.plan === undefined
      ? [{ noteId: note.id, title: note.title }]
      : [],
  );

/** At most this many open notes are named in a refusal's message (all are in `openNotes`). */
const NAMED_IN_MESSAGE = 5;

/**
 * `WORKFLOW_NOTES_OPEN`: a Specification transition to `terminal completed` refused while notes
 * nobody accounted for are open; `openNotes` names every one of them.
 */
export class NotesOpenError extends WorkflowError {
  readonly openNotes: readonly OpenNote[];

  constructor(open: readonly OpenNote[]) {
    const named = open
      .slice(0, NAMED_IN_MESSAGE)
      .map((note) => `"${note.title}"`)
      .join(', ');
    const more =
      open.length > NAMED_IN_MESSAGE ? ` and ${String(open.length - NAMED_IN_MESSAGE)} more` : '';
    super(
      'WORKFLOW_NOTES_OPEN',
      `The Specification cannot complete while notes are open and unaccounted for: ${named}${more}. Resolve or reject each one; the owner can also give it to a Task or postpone it outside the Specification.`,
    );
    this.openNotes = open;
  }
}
