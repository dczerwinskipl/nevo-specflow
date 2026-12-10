import type { AgentNoteEvent } from '@nevo/specflow-contracts/documents';
import { describe, expect, it } from 'vitest';

import { agentNote, agentNoteEvent } from '../state/store-contract.test-support';
import { foldAgentNote, needsTaskStatuses, noteHeads } from './state';

const note = { ...agentNote('0b9a8c7d-6e5f-4a3b-9c2d-1e0f9a8b7c6d', '2026-12-10T08:00:00.000Z') };
const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const at = (minute: number) => `2026-12-10T09:${String(minute).padStart(2, '0')}:00.000Z`;
const event = (
  n: number,
  change: AgentNoteEvent['change'],
  previous: number | null,
  supersedes?: number[],
): AgentNoteEvent => ({
  ...agentNoteEvent(id(n), note.id, at(n), change, previous === null ? null : id(previous)),
  ...(supersedes !== undefined ? { supersedes: supersedes.map(id) } : {}),
});
const resolve = (resolution: 'implemented' | 'task-created' = 'implemented', taskId?: string) =>
  ({
    kind: 'resolve',
    resolution,
    reason: 'Done.',
    ...(taskId !== undefined ? { taskId } : {}),
  }) as const;
const reject = { kind: 'reject', reason: 'Not worth it.' } as const;
const reopen = { kind: 'reopen', reason: 'Not fixed.' } as const;
const retarget = (taskId: string | null) => ({ kind: 'retarget', targetTaskId: taskId }) as const;

describe('foldAgentNote', () => {
  it('reads a note without events as open about its own target', () => {
    expect(foldAgentNote(note, [])).toEqual({
      note,
      events: [],
      state: {
        status: 'open',
        storedStatus: 'open',
        target: {},
        revision: note.id,
        changedAt: note.createdAt,
      },
    });
  });

  it('follows a chain: resolve, reopen, retarget (keeps the status), reject', () => {
    const chain = [
      event(1, resolve(), null),
      event(2, reopen, 1),
      event(3, retarget('api'), 2),
      event(4, reject, 3),
    ];

    expect(foldAgentNote(note, chain.slice(0, 1)).state).toMatchObject({
      status: 'done',
      statusEventId: id(1),
      revision: id(1),
      changedAt: at(1),
    });
    expect(foldAgentNote(note, chain.slice(0, 3)).state).toEqual({
      status: 'open',
      storedStatus: 'open',
      target: { taskId: 'api' },
      statusEventId: id(2),
      revision: id(3),
      changedAt: at(3),
    });
    // Events of other notes and the given order are ignored; history is oldest first.
    const entry = foldAgentNote(note, [
      chain[3]!,
      { ...chain[0]!, id: id(9), noteId: id(8) },
      ...chain.slice(0, 3),
    ]);
    expect(entry.events.map((each) => each.id)).toEqual([id(1), id(2), id(3), id(4)]);
    expect(entry.state).toMatchObject({ status: 'rejected', target: { taskId: 'api' } });
  });

  it('shows a fork whose heads agree and keeps their status, never picking one by time', () => {
    const fork = [event(1, resolve(), null), event(2, resolve('implemented'), null)];
    const { state } = foldAgentNote(note, fork);

    expect(state).toEqual({
      status: 'done',
      storedStatus: 'done',
      target: {},
      revision: id(2),
      changedAt: at(2),
      diverged: {
        heads: [
          { eventId: id(1), status: 'done', target: {} },
          { eventId: id(2), status: 'done', target: {} },
        ],
      },
    });
  });

  it('reads a fork whose heads disagree as open about the whole Specification until a change joins it', () => {
    const fork = [
      event(1, retarget('api'), null),
      event(2, resolve(), 1),
      event(3, reject, 1),
      event(4, retarget('web'), 3),
    ];
    expect(foldAgentNote(note, fork).state).toMatchObject({
      status: 'open',
      storedStatus: 'open',
      target: {},
      diverged: {
        heads: [
          { eventId: id(2), status: 'done', target: { taskId: 'api' } },
          { eventId: id(4), status: 'rejected', target: { taskId: 'web' } },
        ],
      },
    });

    const joined = [...fork, event(5, resolve(), 4, [2])];
    expect(noteHeads(joined).map((head) => head.id)).toEqual([id(5)]);
    const { state } = foldAgentNote(note, joined);
    expect(state).toMatchObject({ status: 'done', statusEventId: id(5), revision: id(5) });
    expect(state.diverged).toBeUndefined();
  });

  it('reads a Task resolution open again while its Task is removed or cancelled, and done once it is back', () => {
    const resolved = [event(1, resolve('task-created', 'api'), null)];
    expect(needsTaskStatuses(resolved)).toBe(true);
    expect(needsTaskStatuses([event(1, resolve(), null)])).toBe(false);

    expect(foldAgentNote(note, resolved, new Map([['api', 'draft']])).state.status).toBe('done');
    expect(foldAgentNote(note, resolved, new Map()).state).toMatchObject({
      status: 'open',
      storedStatus: 'done',
      statusEventId: id(1),
      reopened: { reason: 'task-removed', taskId: 'api' },
    });
    expect(foldAgentNote(note, resolved, new Map([['api', 'cancelled']])).state).toMatchObject({
      status: 'open',
      reopened: { reason: 'task-cancelled', taskId: 'api' },
    });
    expect(foldAgentNote(note, resolved, new Map([['api', 'on-hold']])).state.status).toBe('done');
  });

  it('fails closed on a history that names itself', () => {
    const loop = [event(1, resolve(), 2), event(2, reopen, 1)];

    expect(() => foldAgentNote(note, loop)).toThrow(
      expect.objectContaining({ code: 'WORKFLOW_STATE_CORRUPT' }) as Error,
    );
  });
});
