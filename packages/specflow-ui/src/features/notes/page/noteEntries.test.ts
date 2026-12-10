import { describe, expect, it } from 'vitest';
import type { AgentNoteEntry } from '@nevo/specflow-contracts/documents';
import { closingEvent, filterCounts, filterNotes, isConflict, previewNotes } from './noteEntries';
import {
  allNoteEntries,
  closedNoteEntries,
  conflictNote,
  openNote,
  rejectedNote,
  reopenedNote,
  taskCreatedNote,
} from './noteEntries.stories-support';

const ids = (entries: readonly AgentNoteEntry[]) => entries.map((entry) => entry.note.id);

describe('note entries', () => {
  it('filters by the effective status: open again and conflict count as open', () => {
    const open = filterNotes(allNoteEntries, 'open');
    expect(open).toHaveLength(5);
    expect(ids(open)).toContain(reopenedNote.note.id);
    expect(ids(open)).toContain(conflictNote.note.id);
    expect(ids(filterNotes(allNoteEntries, 'rejected'))).toEqual([rejectedNote.note.id]);
  });

  it('orders open notes first, then closed ones, the latest change first in each', () => {
    const all = filterNotes(allNoteEntries, 'all');
    expect(all.slice(0, 5).every((entry) => entry.state.status === 'open')).toBe(true);
    expect(all[0]!.note.id).toBe(conflictNote.note.id);
    expect(all[5]!.note.id).toBe(rejectedNote.note.id);
  });

  it('previews at most three, the latest closed when none is open', () => {
    expect(previewNotes(allNoteEntries)).toHaveLength(3);
    expect(ids(previewNotes(closedNoteEntries))[0]).toBe(rejectedNote.note.id);
  });

  it('counts All as the sum of the Runtime counts', () => {
    expect(filterCounts({ open: 5, done: 2, rejected: 1 })).toEqual({
      open: 5,
      done: 2,
      rejected: 1,
      all: 8,
    });
  });

  it('is a conflict only when the forked heads disagree', () => {
    expect(isConflict(conflictNote)).toBe(true);
    const agreed: AgentNoteEntry = {
      ...conflictNote,
      state: {
        ...conflictNote.state,
        status: 'done',
        storedStatus: 'done',
        statusEventId: conflictNote.events[0]!.id,
        diverged: {
          heads: conflictNote.state.diverged!.heads.map((head) => ({ ...head, status: 'done' })),
        },
      },
    };
    expect(isConflict(agreed)).toBe(false);
    expect(isConflict(openNote)).toBe(false);
  });

  it('finds the closing event, also of a note open again', () => {
    expect(closingEvent(taskCreatedNote)?.change.kind).toBe('resolve');
    expect(closingEvent(reopenedNote)?.change.kind).toBe('resolve');
    expect(closingEvent(openNote)).toBeUndefined();
    expect(closingEvent(conflictNote)).toBeUndefined();
  });
});
