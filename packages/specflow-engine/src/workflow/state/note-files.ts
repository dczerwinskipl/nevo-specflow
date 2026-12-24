import type { AgentNote, AgentNoteEvent } from '@nevo/specflow-contracts/documents';

import { WorkflowError } from '../errors';
import {
  byCreation,
  InvalidNoteFileError,
  parseAgentNote,
  parseAgentNoteEvent,
} from './note-codec';
import { eventsByNote, followsItself, parentsOf } from './note-fold';
import type { AgentNoteFiles, NoteFileCause, UnreadableNoteFile } from './store';

/** One file of the notes folder: its text, or why it could not be read at all. */
export type NoteFileContent = {
  readonly name: string;
  readonly noteId: string;
  /** The file is an event of the note. */
  readonly eventId?: string;
} & ({ readonly text: string } | { readonly problem: string });

/**
 * The notes of a folder from its files. A file that does not read back stops nothing but its own
 * note: the note is left out with all its changes, since a part of its history would say something
 * else, and `unreadable` names the file and why. So does an event whose note file is missing, an event
 * that follows one whose file is missing, and every event of a note whose changes follow each other in
 * a circle. A lost event that no other names leaves no trace, so it is not reported. Pure.
 */
export function noteFilesOf(files: readonly NoteFileContent[], folder: string): AgentNoteFiles {
  const notes: AgentNote[] = [];
  const events: { readonly event: AgentNoteEvent; readonly name: string }[] = [];
  const unreadable: UnreadableNoteFile[] = [];
  const report = (name: string, noteId: string, reason: string, cause?: NoteFileCause) =>
    unreadable.push({
      noteId,
      path: `${folder}/${name}`,
      reason,
      ...(cause !== undefined ? { cause } : {}),
    });

  for (const file of files) {
    if ('problem' in file) {
      report(file.name, file.noteId, file.problem);
      continue;
    }

    try {
      if (file.eventId === undefined) {
        notes.push(parseAgentNote(file.text, file.noteId));
      } else {
        events.push({
          event: parseAgentNoteEvent(file.text, file.noteId, file.eventId),
          name: file.name,
        });
      }
    } catch (error) {
      if (!(error instanceof InvalidNoteFileError)) {
        throw error;
      }

      report(file.name, file.noteId, error.reason);
    }
  }

  const present = new Set(
    files.flatMap((file) => (file.eventId === undefined ? [file.noteId] : [])),
  );
  for (const { event, name } of events) {
    if (!present.has(event.noteId)) {
      report(name, event.noteId, 'The file of the note it changes is missing.', {
        code: 'note-missing',
      });
    }
  }

  const circles = new Set(
    [...eventsByNote(events.map(({ event }) => event))].flatMap(([noteId, own]) =>
      followsItself(own) ? [noteId] : [],
    ),
  );
  // Every event file there is, one that does not read back too: that one is reported itself.
  const eventFiles = new Set(files.map((file) => `${file.noteId}.${file.eventId ?? ''}`));
  for (const { event, name } of events) {
    if (!present.has(event.noteId)) {
      continue;
    }

    const lost = parentsOf(event)
      .filter((id) => !eventFiles.has(`${event.noteId}.${id}`))
      .map((id) => `${event.noteId}.${id}.yaml`);
    if (lost.length > 0) {
      report(name, event.noteId, missingBefore(lost), { code: 'changes-missing', files: lost });
    } else if (circles.has(event.noteId)) {
      report(name, event.noteId, 'The changes of the note follow each other in a circle.', {
        code: 'circle',
      });
    }
  }

  const broken = new Set(unreadable.map((file) => file.noteId));

  return {
    notes: notes.filter((note) => !broken.has(note.id)).sort(byCreation),
    events: events.flatMap(({ event }) => (broken.has(event.noteId) ? [] : [event])),
    unreadable: unreadable.sort((left, right) =>
      left.path < right.path ? -1 : left.path > right.path ? 1 : 0,
    ),
  };
}

const missingBefore = (lost: readonly string[]): string => {
  const names = lost.join(', ');

  return lost.length === 1
    ? `The earlier change it follows is missing: ${names}. It may not be committed or pulled yet: get it from the checkout where it was made, or restore it from Git. Only if it is lost everywhere, remove this file and check the note's status, which goes back to before the missing change.`
    : `Earlier changes it follows are missing: ${names}. They may not be committed or pulled yet: get them from the checkout where they were made, or restore them from Git. Only if they are lost everywhere, remove this file and check the note's status, which goes back to before the missing changes.`;
};

/** Unreadable files a message names; the rest are counted. */
const NAMED_IN_MESSAGE = 5;

/** The files and why each does not read back, for a message. */
export function unreadableNoteFilesText(files: readonly UnreadableNoteFile[]): string {
  const named = files.slice(0, NAMED_IN_MESSAGE).map((file) => `${file.path} (${file.reason})`);
  const more =
    files.length > NAMED_IN_MESSAGE ? ` and ${String(files.length - NAMED_IN_MESSAGE)} more` : '';

  return `${named.join(', ')}${more}`;
}

/** "1 agent note file cannot be read", "3 agent note files cannot be read". */
export const unreadableNoteFilesCount = (files: readonly UnreadableNoteFile[]): string =>
  `${String(files.length)} agent note file${files.length === 1 ? '' : 's'} cannot be read`;

/** Refuse work on the note `noteId` when one of its files does not read back. */
export function assertNoteReadable(
  files: Pick<AgentNoteFiles, 'unreadable'>,
  noteId: string,
): void {
  const own = files.unreadable.filter((file) => file.noteId === noteId);
  if (own.length > 0) {
    throw new WorkflowError(
      'WORKFLOW_STATE_CORRUPT',
      `The agent note "${noteId}" cannot be read: ${unreadableNoteFilesText(own)}. Restore or correct the file; nothing was changed.`,
    );
  }
}
