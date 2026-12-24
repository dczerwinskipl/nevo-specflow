import type { AgentNoteEvent } from '@nevo/specflow-contracts/documents';
import { describe, expect, it } from 'vitest';

import { serializeAgentNote, serializeAgentNoteEvent } from './note-codec';
import { noteFilesOf, type NoteFileContent } from './note-files';
import { agentNote, agentNoteEvent } from './store-contract.test-support';

const NOTE = '0b9a8c7d-6e5f-4a3b-9c2d-1e0f9a8b7c6d';
const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const noteFile: NoteFileContent = {
  name: `${NOTE}.yaml`,
  noteId: NOTE,
  text: serializeAgentNote(agentNote(NOTE, '2026-12-10T08:00:00.000Z')),
};
const eventFile = (
  n: number,
  previous: number | null,
  given: Partial<AgentNoteEvent> = {},
): NoteFileContent => ({
  name: `${NOTE}.${id(n)}.yaml`,
  noteId: NOTE,
  eventId: id(n),
  text: serializeAgentNoteEvent({
    ...agentNoteEvent(
      id(n),
      NOTE,
      `2026-12-10T09:0${String(n)}:00.000Z`,
      undefined,
      previous === null ? null : id(previous),
    ),
    ...given,
  }),
});

/** A plan (version 3), the changes of two clones after it, and the change (version 1) that joins them. */
const planned = eventFile(1, null, {
  schemaVersion: 3,
  change: { kind: 'plan', taskIds: ['api'], taskTitles: ['API'] },
});
const ours = eventFile(2, 1);
const theirs = eventFile(3, 1);
const joined = eventFile(4, 2, { supersedes: [id(3)] });

describe('noteFilesOf', () => {
  it('reports nothing for a complete history, in whatever order the files of two clones came', () => {
    for (const files of [
      [noteFile, planned, ours, theirs, joined],
      [noteFile, planned, theirs, ours],
      [joined, theirs, ours, planned, noteFile],
    ]) {
      const read = noteFilesOf(files, 'notes');
      expect(read.unreadable).toEqual([]);
      expect(read.events).toHaveLength(files.length - 1);
    }
  });

  it('names every missing change a change joined', () => {
    const { notes, events, unreadable } = noteFilesOf([noteFile, joined], 'notes');
    expect([notes, events]).toEqual([[], []]);
    expect(unreadable).toHaveLength(1);
    expect(unreadable[0]?.reason).toContain(`${NOTE}.${id(2)}.yaml, ${NOTE}.${id(3)}.yaml`);
    expect(unreadable[0]?.cause).toEqual({
      code: 'changes-missing',
      files: [`${NOTE}.${id(2)}.yaml`, `${NOTE}.${id(3)}.yaml`],
    });
  });

  it('reports a change that does not read back itself, not as missing for the ones after it', () => {
    const broken = { name: planned.name, noteId: NOTE, eventId: id(1), text: 'not: [an event' };
    expect(
      noteFilesOf([noteFile, broken, ours, theirs], 'notes').unreadable.map((file) => file.path),
    ).toEqual([`notes/${planned.name}`]);
  });
});
