import { describe, expect, it } from 'vitest';
import { AGENT_NOTE_BATCH_MAX, type AgentNoteEntry } from '@nevo/specflow-contracts/documents';
import { allSelectable, selectionOf, toggled } from '../batch/noteSelection';
import {
  closingEvent,
  groupNotes,
  isConflict,
  noteNext,
  previewNotes,
  viewCounts,
  viewOf,
  type NoteGroup,
} from './noteEntries';
import {
  carriedBy,
  closedNoteEntries,
  conflictNote,
  decidedDecisionNote,
  declinedNote,
  everyGroupEntries,
  fallbackNote,
  openNote,
  outsideNote,
  ownerDecisionNote,
  plannedNote,
  postponedNote,
  rejectedNote,
  reopenedNote,
  taskCreatedNote,
  withAttention,
  workingNote,
} from './noteEntries.stories-support';

const entries = everyGroupEntries.map(withAttention);
const ids = (listed: readonly AgentNoteEntry[]) => listed.map((entry) => entry.note.id);
const sizes = (groups: readonly NoteGroup[]) =>
  groups.map((group) => [group.id, group.entries.length]);

describe('note entries', () => {
  it('groups each view by what happens next, the owner’s decisions first', () => {
    expect(sizes(groupNotes(entries, 'attention', { specEnded: false }))).toEqual([
      ['decide', 1],
      ['came-back', 4],
      ['new', 2],
    ]);
    expect(sizes(groupNotes(entries, 'planned', { specEnded: false }))).toEqual([
      ['working', 1],
      ['waiting', 2],
      ['postponed', 1],
    ]);
    expect(sizes(groupNotes(entries, 'all', { specEnded: false }))).toEqual([
      ['attention', 7],
      ['planned', 4],
      ['done', 2],
      ['outside', 1],
      ['rejected', 1],
    ]);
    expect(viewCounts(entries, false)).toEqual({ attention: 7, planned: 4, all: 15 });
  });

  it('lists a decision whose agent asks with what waits for the owner', () => {
    const by = (state: 'working' | 'asks') =>
      carriedBy(decidedDecisionNote, {
        kind: 'session',
        state,
        startedBy: 'automation',
        sessionId: 'session-1',
        provider: 'codex',
        startedAt: '2026-12-25T10:00:00.000Z',
      });

    expect([noteNext(by('asks'), false), viewOf(by('asks'), false)]).toEqual([
      'decide',
      'attention',
    ]);
    expect([noteNext(by('working'), false), viewOf(by('working'), false)]).toEqual([
      'executing',
      'planned',
    ]);
  });

  it('keeps every note the owner looks at again apart from the new ones', () => {
    const cameBack = groupNotes(entries, 'attention', { specEnded: false }).find(
      (group) => group.id === 'came-back',
    )!;
    expect(ids(cameBack.entries).sort()).toEqual(
      [declinedNote, fallbackNote, reopenedNote, conflictNote].map((entry) => entry.note.id).sort(),
    );
  });

  it('says an agent works on a note only while a started Task has not done its part', () => {
    expect(noteNext(workingNote, false)).toBe('working');
    // T-02 has done its part; no agent of T-05 has started since the note was given to it.
    expect(noteNext(plannedNote, false)).toBe('waiting');
    const partDone: AgentNoteEntry = {
      ...plannedNote,
      state: {
        ...plannedNote.state,
        plan: {
          by: 'plan',
          tasks: plannedNote.state.plan!.tasks.map((task) =>
            task.handled ? { ...task, inWork: true as const } : task,
          ),
        },
      },
    };
    expect(noteNext(partDone, false)).toBe('waiting');
  });

  it('lists a decision a step carries out as planned', () => {
    expect(viewOf(withAttention(decidedDecisionNote), false)).toBe('planned');
  });

  it('searches the titles of every note, whatever the view', () => {
    const found = groupNotes(entries, 'planned', { term: ' TOKENS in local ', specEnded: false });
    expect(found.map((group) => [group.id, ids(group.entries)])).toEqual([
      ['rejected', [rejectedNote.note.id]],
    ]);
  });

  it('calls the open notes of an ended Specification left open, needing nothing', () => {
    expect(viewCounts(entries, true)).toMatchObject({ attention: 0, planned: 0 });
    expect(groupNotes(entries, 'all', { specEnded: true })[0]!.id).toBe('left-open');
  });

  it('previews at most three: the owner’s part first, the latest recorded in each', () => {
    expect(ids(previewNotes(entries, false))[0]).toBe(ownerDecisionNote.note.id);
    expect(previewNotes(entries, false)).toHaveLength(3);
    expect(ids(previewNotes([taskCreatedNote, withAttention(openNote)], false))[0]).toBe(
      openNote.note.id,
    );
    expect(previewNotes(closedNoteEntries, false)).toHaveLength(3);
  });

  it('ticks open notes only, and leaves a decision request out of a change', () => {
    const ticked = allSelectable([...entries, withAttention(decidedDecisionNote)]);
    expect(ticked.has(rejectedNote.note.id)).toBe(false);
    expect(ticked.has(outsideNote.note.id)).toBe(false);
    expect(ticked.has(decidedDecisionNote.note.id)).toBe(false);

    const selection = selectionOf(entries, ticked);
    expect(selection.leftOut).toBe(1);
    expect(ids(selection.notes)).not.toContain(ownerDecisionNote.note.id);
    expect(ids(selection.notes)).toEqual(
      expect.arrayContaining([openNote.note.id, plannedNote.note.id, postponedNote.note.id]),
    );
    expect(selection.planned).toBe(4);
  });

  it('never ticks more notes than one change takes', () => {
    const many = Array.from({ length: AGENT_NOTE_BATCH_MAX + 1 }, (_, index) => {
      const entry = withAttention(openNote);

      return { ...entry, note: { ...entry.note, id: `note-${String(index)}` } };
    });
    const last = many.at(-1)!.note.id;
    const full = allSelectable(many);
    expect(full.size).toBe(AGENT_NOTE_BATCH_MAX);
    expect(toggled(many, full, last)).toBe(full);
    // Ticks a search hides give way to one the owner can see.
    expect([...toggled(many.slice(-1), full, last)]).toEqual([last]);
    expect(toggled(many, toggled(many, full, 'note-0'), last).has(last)).toBe(true);
  });

  it('is a conflict when two places planned the note in different Tasks', () => {
    const { diverged } = conflictNote.state;
    const planned: AgentNoteEntry = {
      ...conflictNote,
      state: {
        ...conflictNote.state,
        diverged: { heads: diverged!.heads.map((head) => ({ ...head, status: 'open' })) },
      },
    };
    expect(isConflict(withAttention(planned))).toBe(true);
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
