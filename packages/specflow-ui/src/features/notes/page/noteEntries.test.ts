import { describe, expect, it } from 'vitest';
import { AGENT_NOTE_BATCH_MAX, type AgentNoteEntry } from '@nevo/specflow-contracts/documents';
import { groupToggled, selectionOf, toggled } from '../batch/noteSelection';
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

const NOW = { specEnded: false, held: false };
const HELD = { specEnded: false, held: true };
const ENDED = { specEnded: true, held: false };
const entries = everyGroupEntries.map(withAttention);
const ids = (listed: readonly AgentNoteEntry[]) => listed.map((entry) => entry.note.id);
const sizes = (groups: readonly NoteGroup[]) =>
  groups.map((group) => [group.id, group.entries.length]);

/** Every note of the list ticked, as one group. */
const all = (listed: readonly AgentNoteEntry[]) => groupToggled(listed, new Set(), listed);

describe('note entries', () => {
  it('groups each view by what happens next, the owner’s decisions first', () => {
    expect(sizes(groupNotes(entries, 'attention', NOW))).toEqual([
      ['decide', 1],
      ['came-back', 4],
      ['new', 2],
    ]);
    expect(sizes(groupNotes(entries, 'planned', NOW))).toEqual([
      ['working', 1],
      ['waiting', 2],
      ['postponed', 1],
    ]);
    expect(sizes(groupNotes(entries, 'all', NOW))).toEqual([
      ['attention', 7],
      ['planned', 4],
      ['done', 2],
      ['outside', 1],
      ['rejected', 1],
    ]);
    expect(viewCounts(entries, NOW)).toEqual({ attention: 7, planned: 4, all: 15 });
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

    expect([noteNext(by('asks'), NOW), viewOf(by('asks'), NOW)]).toEqual(['decide', 'attention']);
    expect([noteNext(by('working'), NOW), viewOf(by('working'), NOW)]).toEqual([
      'executing',
      'planned',
    ]);
  });

  it('keeps every note the owner looks at again apart from the new ones', () => {
    const cameBack = groupNotes(entries, 'attention', NOW).find(
      (group) => group.id === 'came-back',
    )!;
    expect(ids(cameBack.entries).sort()).toEqual(
      [declinedNote, fallbackNote, reopenedNote, conflictNote].map((entry) => entry.note.id).sort(),
    );
  });

  it('says an agent works on a note only while a started Task has not done its part', () => {
    expect(noteNext(workingNote, NOW)).toBe('working');
    // T-02 has done its part; no agent of T-05 has started since the note was given to it.
    expect(noteNext(plannedNote, NOW)).toBe('waiting');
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
    expect(noteNext(partDone, NOW)).toBe('waiting');
  });

  it('lists a decision a step carries out as planned', () => {
    expect(viewOf(withAttention(decidedDecisionNote), NOW)).toBe('planned');
  });

  it.each([
    'automation-off',
    'automation-paused',
    'not-carried-out',
    'no-agent',
    'no-step',
  ] as const)('plans a decision left to the owner (%s) while another agent works', (reason) => {
    const left = withAttention(carriedBy(decidedDecisionNote, { kind: 'owner', reason }));
    const notes = [withAttention(openNote), left];

    expect(viewOf(left, NOW)).toBe('attention');
    expect(viewCounts(notes, NOW)).toEqual({ attention: 2, planned: 0, all: 2 });
    expect(ids(previewNotes(notes, NOW))[0]).toBe(left.note.id);

    expect(sizes(groupNotes(notes, 'planned', HELD))).toEqual([['executing', 1]]);
    expect(viewCounts(notes, HELD)).toEqual({ attention: 1, planned: 1, all: 2 });
    expect(ids(previewNotes(notes, HELD))[0]).toBe(openNote.note.id);
    expect(all(notes)).toEqual(new Set([openNote.note.id]));
  });

  it('keeps with the owner a decision they can change while an agent works', () => {
    const left = withAttention(
      carriedBy(decidedDecisionNote, { kind: 'owner', reason: 'no-step' }),
    );
    const changeable: AgentNoteEntry = {
      ...left,
      state: { ...left.state, decision: { ...left.state.decision, whileAgentWorks: true } },
    };

    expect([viewOf(left, HELD), viewOf(changeable, HELD)]).toEqual(['planned', 'attention']);
  });

  it('keeps what still waits for the decision or an answer with the owner while an agent works', () => {
    const request = withAttention(
      carriedBy(ownerDecisionNote, { kind: 'owner', reason: 'automation-off' }),
    );

    expect(noteNext(request, HELD)).toBe('decide');
    expect(viewCounts(entries, HELD)).toEqual(viewCounts(entries, NOW));
  });

  it('searches the titles of every note, whatever the view', () => {
    const found = groupNotes(entries, 'planned', { term: ' TOKENS in local ', ...NOW });
    expect(found.map((group) => [group.id, ids(group.entries)])).toEqual([
      ['rejected', [rejectedNote.note.id]],
    ]);
  });

  it('calls the open notes of an ended Specification left open, needing nothing', () => {
    expect(viewCounts(entries, ENDED)).toMatchObject({ attention: 0, planned: 0 });
    expect(groupNotes(entries, 'all', ENDED)[0]!.id).toBe('left-open');
  });

  it('previews at most three: the owner’s part first, the latest recorded in each', () => {
    expect(ids(previewNotes(entries, NOW))[0]).toBe(ownerDecisionNote.note.id);
    expect(previewNotes(entries, NOW)).toHaveLength(3);
    expect(ids(previewNotes([taskCreatedNote, withAttention(openNote)], NOW))[0]).toBe(
      openNote.note.id,
    );
    expect(previewNotes(closedNoteEntries, NOW)).toHaveLength(3);
  });

  it('ticks open notes only, and leaves a decision request out of a change', () => {
    const ticked = all([...entries, withAttention(decidedDecisionNote)]);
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
    const full = all(many);
    expect(full.size).toBe(AGENT_NOTE_BATCH_MAX);
    expect(toggled(many, full, last)).toBe(full);
    // Ticks a search hides give way to one the owner can see.
    expect([...toggled(many.slice(-1), full, last)]).toEqual([last]);
    expect(toggled(many, toggled(many, full, 'note-0'), last).has(last)).toBe(true);
  });

  it('ticks a group as far as one change takes, and unticks it once nothing more fits', () => {
    const many = Array.from({ length: AGENT_NOTE_BATCH_MAX + 1 }, (_, index) => {
      const entry = withAttention(openNote);

      return { ...entry, note: { ...entry.note, id: `note-${String(index)}` } };
    });
    const [first, ...rest] = many;
    const one = groupToggled(many, new Set(), [first!]);
    expect([...one]).toEqual(['note-0']);

    const both = groupToggled(many, one, rest);
    expect(both.size).toBe(AGENT_NOTE_BATCH_MAX);
    expect(both.has('note-0')).toBe(true);
    // Only the group's own ticks go.
    expect([...groupToggled(many, both, rest)]).toEqual(['note-0']);
    // Some ticked: the rest of the group joins them.
    expect(groupToggled(rest, new Set(['note-3']), rest).size).toBe(AGENT_NOTE_BATCH_MAX);
    // A tick the search hides stays while there is room for it.
    const found = rest.slice(0, 2);
    expect([...groupToggled(found, one, found)]).toEqual(['note-0', 'note-1', 'note-2']);
    expect([...groupToggled(rest, one, rest)]).not.toContain('note-0');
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
