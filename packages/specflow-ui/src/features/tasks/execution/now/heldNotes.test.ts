import { describe, expect, it } from 'vitest';
import type { NotesGateStatus } from '@nevo/specflow-contracts/workflow';
import type { DoneWhen } from '../presentation';
import { decisionsNotShown, doneWhenBeside, type NotesInNeedsYou } from './heldNotes';

const gate = (
  open: readonly string[],
  { more = 0, scope = 'all', unreadable }: GateOptions = {},
): NotesGateStatus => ({
  id: 'all-notes',
  type: 'notes',
  label: 'No agent note is open',
  labelDeclared: false,
  noteScope: scope,
  scope: { kind: 'specification', specId: 'sso' },
  status: 'unsatisfied',
  openCount: open.length + more,
  notes: open.map((noteId) => ({ noteId, kind: 'issue', title: `Note ${noteId}` })),
  ...(unreadable ? { unreadable: [...unreadable] } : {}),
});

interface GateOptions {
  /** Open notes the gate counts and does not name. */
  readonly more?: number;
  readonly scope?: NotesGateStatus['noteScope'];
  readonly unreadable?: readonly string[];
}

const needsYou = (notes: readonly string[], files: readonly string[] = []): NotesInNeedsYou => ({
  notes: new Set(notes),
  files: new Set(files),
});
const beside = (value: NotesGateStatus, shown: NotesInNeedsYou | undefined) =>
  doneWhenBeside({ groups: [{ gates: [value] }] }, shown)?.groups[0]?.gates[0];

describe('doneWhenBeside', () => {
  it('leaves out a notes gate whose notes and files all have a Needs you row', () => {
    expect(beside(gate(['a', 'b']), needsYou(['a', 'b']))).toBeUndefined();
    expect(beside(gate([], { unreadable: ['n.yaml'] }), needsYou([], ['n.yaml']))).toBeUndefined();
    expect(
      beside(gate(['a'], { unreadable: ['n.yaml'] }), needsYou(['a'], ['n.yaml'])),
    ).toBeUndefined();
    // The gate names the oldest only; Needs you lists every one.
    expect(beside(gate(['a'], { more: 2 }), needsYou(['a', 'b', 'c']))).toBeUndefined();
  });

  it('keeps what the gate holds without a Needs you row', () => {
    expect(beside(gate(['a', 'b']), needsYou(['a']))).toMatchObject({
      openCount: 1,
      notes: [{ noteId: 'b' }],
      restOnly: true,
    });
    expect(beside(gate(['a'], { unreadable: ['n.yaml'] }), needsYou(['a']))).toMatchObject({
      openCount: 0,
      unreadable: ['n.yaml'],
    });
    expect(beside(gate(['a'], { more: 2 }), needsYou(['a', 'b']))).toMatchObject({ openCount: 1 });
    // A gate about the Specification's own notes may count others than Needs you lists.
    expect(
      beside(gate(['a'], { more: 1, scope: 'specification' }), needsYou(['a', 'b'])),
    ).toMatchObject({ openCount: 1 });
  });

  it('changes nothing without such rows, and no gate that is met', () => {
    const open = gate(['a']);
    expect(beside(open, undefined)).toBe(open);
    expect(beside(open, needsYou([]))).toBe(open);
    const met: NotesGateStatus = { ...gate([]), status: 'satisfied' };
    expect(beside(met, needsYou(['a']))).toBe(met);
  });

  it('keeps "Then" when no gate is left', () => {
    const done: DoneWhen = { groups: [{ gates: [gate(['a'])] }], then: 'Review' };
    expect(doneWhenBeside(done, needsYou(['a']))).toEqual({ groups: [], then: 'Review' });
  });
});

describe('decisionsNotShown', () => {
  it('leaves the requests that neither Needs you nor "Done when" names', () => {
    const requests = ['a', 'b', 'c'].map((noteId) => ({
      noteId,
      title: noteId,
      phase: 'awaiting-owner' as const,
    }));
    const done: DoneWhen = { groups: [{ gates: [gate(['b'])] }] };
    expect(decisionsNotShown(requests, done, needsYou(['a'])).map((note) => note.noteId)).toEqual([
      'c',
    ]);
    expect(decisionsNotShown(requests, undefined, undefined)).toHaveLength(3);
  });
});
