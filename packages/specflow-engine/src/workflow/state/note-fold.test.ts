import type { AgentNoteEvent } from '@nevo/specflow-contracts/documents';
import { describe, expect, it } from 'vitest';

import type { TaskStatus } from '../../tasks/resource/model';
import { agentNote, agentNoteEvent } from './store-contract.test-support';
import { foldAgentNote, needsTaskStatuses, noteHeads, notHandledBy } from './note-fold';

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
/**
 * The Specification's Tasks by id with their status, titled after their id; `finished` is a Task
 * whose run ended.
 */
const tasksWith = (statuses: Record<string, TaskStatus | 'finished'>) =>
  new Map(
    Object.entries(statuses).map(([taskId, status]) => [
      taskId,
      {
        status: status === 'finished' ? ('ready' as const) : status,
        title: `Task ${taskId}`,
        finished: status === 'finished',
      },
    ]),
  );
const reopen = { kind: 'reopen', reason: 'Not fixed.' } as const;
const retarget = (taskId: string | null) => ({ kind: 'retarget', targetTaskId: taskId }) as const;

describe('notHandledBy', () => {
  it('says why a Task takes no note: not registered, cancelled, or finished', () => {
    const tasks = tasksWith({ ready: 'ready', gone: 'cancelled', done: 'finished' });
    expect(notHandledBy(tasks.get('ready'))).toBeUndefined();
    expect(notHandledBy(tasks.get('gone'))).toBe('was cancelled');
    expect(notHandledBy(tasks.get('done'))).toBe('has finished');
    expect(notHandledBy(tasks.get('missing'))).toBe('is not a Task of the Specification');
  });
});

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
      // Both decide alike (same resolution, no Task); the lower id stands for them.
      statusEventId: id(1),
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
    expect(needsTaskStatuses(note, resolved)).toBe(true);
    expect(needsTaskStatuses(note, [event(1, resolve(), null)])).toBe(false);

    expect(foldAgentNote(note, resolved, tasksWith({ api: 'draft' })).state.status).toBe('done');
    expect(foldAgentNote(note, resolved, new Map()).state).toMatchObject({
      status: 'open',
      storedStatus: 'done',
      statusEventId: id(1),
      reopened: { reason: 'task-removed', taskId: 'api' },
    });
    expect(foldAgentNote(note, resolved, tasksWith({ api: 'cancelled' })).state).toMatchObject({
      status: 'open',
      reopened: { reason: 'task-cancelled', taskId: 'api' },
    });
    expect(foldAgentNote(note, resolved, tasksWith({ api: 'on-hold' })).state.status).toBe('done');
  });

  it('names the Task of a derived reopen: its current title, else the stored one, else none (an old event)', () => {
    const titled = [event(1, { ...resolve('task-created', 'api'), taskTitle: 'Login API' }, null)];

    expect(foldAgentNote(note, titled, new Map()).state.reopened).toEqual({
      reason: 'task-removed',
      taskId: 'api',
      taskTitle: 'Login API',
    });
    expect(foldAgentNote(note, titled, tasksWith({ api: 'cancelled' })).state.reopened).toEqual({
      reason: 'task-cancelled',
      taskId: 'api',
      taskTitle: 'Task api',
    });
    // An event stored before titles: still valid, the reopen names the Task by id only.
    const old = [event(1, resolve('task-created', 'api'), null)];
    expect(foldAgentNote(note, old, new Map()).state.reopened).toEqual({
      reason: 'task-removed',
      taskId: 'api',
    });
  });

  it('never keeps done from resolutions that disagree on their Task, through a merge and a retarget', () => {
    // 1. Two checkouts resolve the note as task-created, each with its own Task.
    const api = event(1, resolve('task-created', 'api'), null);
    const web = event(2, resolve('task-created', 'web'), null);
    expect(foldAgentNote(note, [api], tasksWith({ api: 'draft' })).state.status).toBe('done');
    expect(foldAgentNote(note, [web], tasksWith({ web: 'draft' })).state.status).toBe('done');

    // 2. The histories merge: two heads, both done but by different Tasks, so a conflict: open.
    const merged = [api, web];
    const both = tasksWith({ api: 'draft', web: 'draft' });
    expect(foldAgentNote(note, merged, both).state).toMatchObject({
      status: 'open',
      storedStatus: 'open',
      diverged: { heads: [{ eventId: id(1) }, { eventId: id(2) }] },
    });
    expect(foldAgentNote(note, merged, both).state.statusEventId).toBeUndefined();

    // 3. A retarget joins them: it never restores done.
    const retargeted = [...merged, event(3, retarget('api'), 2, [1])];
    const joined = foldAgentNote(note, retargeted, both).state;
    expect(joined).toMatchObject({
      status: 'open',
      storedStatus: 'open',
      target: { taskId: 'api' },
    });
    expect(joined.diverged).toBeUndefined();
    expect(joined.statusEventId).toBeUndefined();

    // 4. The Tasks go: the note stays open (no outcome to reopen), never done.
    for (const tasks of [new Map(), tasksWith({ api: 'cancelled', web: 'cancelled' })]) {
      const state = foldAgentNote(note, retargeted, tasks).state;
      expect(state.status).toBe('open');
      expect(state.reopened).toBeUndefined();
    }
  });

  it('keeps the outcome, and a derived reopen, of agreeing resolutions through a merge and a retarget', () => {
    // 1. Two checkouts resolve the note the same way: task-created with Task api.
    const merged = [
      event(1, resolve('task-created', 'api'), null),
      event(2, resolve('task-created', 'api'), null),
    ];
    // 2. Merged: they agree, so done holds, decided by one of them.
    const tasks = tasksWith({ api: 'draft' });
    expect(foldAgentNote(note, merged, tasks).state).toMatchObject({
      status: 'done',
      storedStatus: 'done',
      statusEventId: id(1),
    });

    // 3. A retarget joins them and keeps the deciding event.
    const retargeted = [...merged, event(3, retarget(null), 2, [1])];
    expect(foldAgentNote(note, retargeted, tasks).state).toMatchObject({
      status: 'done',
      statusEventId: id(1),
      target: {},
    });

    // 4. Task api removed, then cancelled: open again with the reason, at every point.
    for (const history of [merged, retargeted]) {
      expect(foldAgentNote(note, history, new Map()).state).toMatchObject({
        status: 'open',
        storedStatus: 'done',
        reopened: { reason: 'task-removed', taskId: 'api' },
      });
      expect(foldAgentNote(note, history, tasksWith({ api: 'cancelled' })).state).toMatchObject({
        status: 'open',
        reopened: { reason: 'task-cancelled', taskId: 'api' },
      });
    }
  });

  it('reads an open note about a removed, cancelled or finished Task as about the whole Specification', () => {
    const aboutApi = { ...note, target: { taskId: 'api' } };
    expect(needsTaskStatuses(aboutApi, [])).toBe(true);
    expect(needsTaskStatuses(note, [event(1, retarget('api'), null)])).toBe(true);

    expect(foldAgentNote(aboutApi, [], tasksWith({ api: 'ready' })).state.target).toEqual({
      taskId: 'api',
    });
    expect(foldAgentNote(aboutApi, [], tasksWith({ api: 'on-hold' })).state.fallback).toBe(
      undefined,
    );
    expect(foldAgentNote(aboutApi, [], new Map()).state).toMatchObject({
      status: 'open',
      target: {},
      fallback: { reason: 'task-removed', taskId: 'api' },
    });
    expect(foldAgentNote(aboutApi, [], tasksWith({ api: 'cancelled' })).state.fallback).toEqual({
      reason: 'task-cancelled',
      taskId: 'api',
      taskTitle: 'Task api',
    });
    expect(foldAgentNote(aboutApi, [], tasksWith({ api: 'finished' })).state.fallback).toEqual({
      reason: 'task-finished',
      taskId: 'api',
      taskTitle: 'Task api',
    });
    // A retarget to the Task counts like the note's own target; the history keeps it.
    const moved = foldAgentNote(
      note,
      [event(1, retarget('api'), null)],
      tasksWith({ api: 'finished' }),
    );
    expect(moved.state).toMatchObject({ target: {}, fallback: { taskId: 'api' } });
    expect(moved.events).toHaveLength(1);
  });

  it('keeps the target of a handled note, and falls back once it is open again', () => {
    const aboutApi = { ...note, target: { taskId: 'api' } };
    const finished = tasksWith({ api: 'finished' });
    const resolved = [event(1, resolve(), null)];
    expect(foldAgentNote(aboutApi, resolved, finished).state).toMatchObject({
      status: 'done',
      target: { taskId: 'api' },
    });
    expect(foldAgentNote(aboutApi, resolved, finished).state.fallback).toBeUndefined();
    expect(
      foldAgentNote(aboutApi, [...resolved, event(2, reopen, 1)], finished).state,
    ).toMatchObject({
      status: 'open',
      target: {},
      fallback: { reason: 'task-finished', taskId: 'api' },
    });
  });

  it("falls back on a derived reopen whose Task is the note's target, and keeps another live target", () => {
    // Retargeted to api, then resolved by updating api; api is cancelled: open again and Specification-level.
    const updated = [
      event(1, retarget('api'), null),
      event(2, { ...resolve('task-created', 'api'), resolution: 'task-updated' }, 1),
    ];
    expect(foldAgentNote(note, updated, tasksWith({ api: 'cancelled' })).state).toMatchObject({
      status: 'open',
      target: {},
      reopened: { reason: 'task-cancelled', taskId: 'api' },
      fallback: { reason: 'task-cancelled', taskId: 'api' },
    });
    // About web, resolved by creating api; api removed: open again, still about web (its agents get it).
    const aboutWeb = { ...note, target: { taskId: 'web' } };
    const created = [event(1, resolve('task-created', 'api'), null)];
    expect(foldAgentNote(aboutWeb, created, tasksWith({ web: 'ready' })).state).toMatchObject({
      status: 'open',
      target: { taskId: 'web' },
      reopened: { reason: 'task-removed', taskId: 'api' },
    });
  });

  it('falls back from the common target of a fork, and from none when the heads disagree', () => {
    // Two checkouts reopen the note about api: the heads agree (open, about api), api finished.
    const agreeing = [
      event(1, retarget('api'), null),
      event(2, reject, 1),
      event(3, { ...reopen, reason: 'Still there.' }, 2),
      event(4, { ...reopen, reason: 'Not done.' }, 2),
    ];
    expect(foldAgentNote(note, agreeing, tasksWith({ api: 'finished' })).state).toMatchObject({
      status: 'open',
      target: {},
      fallback: { reason: 'task-finished', taskId: 'api' },
      diverged: { heads: [{ eventId: id(3) }, { eventId: id(4) }] },
    });
    // Heads about different Tasks: the whole Specification already, no fallback to explain.
    const split = [event(1, retarget('api'), null), event(2, retarget('web'), null)];
    const state = foldAgentNote(note, split, tasksWith({ api: 'finished', web: 'ready' })).state;
    expect(state.target).toEqual({});
    expect(state.fallback).toBeUndefined();
  });

  it('fails closed on a history that names itself', () => {
    const loop = [event(1, resolve(), 2), event(2, reopen, 1)];

    expect(() => foldAgentNote(note, loop)).toThrow(
      expect.objectContaining({ code: 'WORKFLOW_STATE_CORRUPT' }) as Error,
    );
  });

  it('folds a history of any length', () => {
    const long = Array.from({ length: 20_001 }, (_, index) => ({
      ...event(index, index % 2 === 0 ? reject : reopen, index === 0 ? null : index - 1),
      at: new Date(Date.UTC(2026, 11, 10, 9, 0, index)).toISOString(),
    }));

    expect(foldAgentNote(note, long).state).toMatchObject({
      status: 'rejected',
      statusEventId: id(20_000),
    });
  });

  it('clears prior done status when decide is recorded on a derived-reopened note', () => {
    const history = [
      event(1, resolve('task-created', 'api'), null),
      event(2, { kind: 'decide', instruction: 'Handle directly.', route: { kind: 'in-place' } }, 1),
    ];
    const folded = foldAgentNote(note, history, tasksWith({ api: 'cancelled' }));
    expect(folded.state).toMatchObject({
      status: 'open',
      storedStatus: 'open',
      target: {},
      decision: {
        phase: 'awaiting-execution',
        current: { instruction: 'Handle directly.', route: { kind: 'in-place' } },
      },
    });
  });
});
