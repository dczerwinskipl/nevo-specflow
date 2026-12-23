import { describe, expect, it } from 'vitest';
import type { ActiveWork } from '@nevo/specflow-contracts/specs/workspace';
import { taskProgressParts, taskWorkParts, taskWorkStatesOf } from './TaskProgress';

describe('the Task bar by state', () => {
  it('orders the Tasks done, in progress, ready, waiting, then ended, without the cancelled', () => {
    expect(
      taskProgressParts(
        { completed: 1, total: 11, cancelled: 3, ended: 1, onHold: 0 },
        { inProgress: 1, ready: 2 },
      ),
    ).toEqual([
      { tone: 'success', count: 1 },
      { tone: 'info', count: 1 },
      { tone: 'neutral', count: 2 },
      { tone: 'track', count: 7 },
      { tone: 'muted', count: 1 },
    ]);
  });

  it('puts the Tasks whose state the surface does not know with the waiting ones, never more than open', () => {
    expect(taskProgressParts({ completed: 2, total: 4 }, { inProgress: 9 })).toEqual([
      { tone: 'success', count: 2 },
      { tone: 'info', count: 2 },
      { tone: 'neutral', count: 0 },
      { tone: 'track', count: 0 },
      { tone: 'muted', count: 0 },
    ]);
  });
});

describe('NOW task work states and bar segments', () => {
  const work = (taskId: string, state: ActiveWork['state']): ActiveWork => ({
    taskId,
    taskTitle: taskId,
    step: { id: 'implement', title: 'Implement' },
    attempt: 1,
    state,
    needsOwner: state !== 'working' && state !== 'stopping' && state !== 'owner-working',
    actor: { actorId: state === 'owner-working' ? 'user:local' : 'agent' },
    activityAt: '2026-12-01T10:00:00.000Z',
  });

  it('counts agent execution apart from owner-working and idle started tasks', () => {
    expect(
      taskWorkStatesOf(
        [
          work('T-1', 'working'),
          work('T-2', 'stopping'),
          work('T-3', 'owner-working'),
          work('T-4', 'waiting-for-owner'),
        ],
        5,
      ),
    ).toEqual({ running: 2, ownerWorking: 1, started: 2 });
  });

  it('keeps owner-working out of the active agent info segment', () => {
    expect(
      taskWorkParts(
        { completed: 1, total: 10, cancelled: 2 },
        { running: 1, ownerWorking: 2, started: 1 },
      ),
    ).toEqual([
      { tone: 'success', count: 1 },
      { tone: 'info', count: 1 },
      { tone: 'info-subtle', count: 3 },
      { tone: 'track', count: 5 },
      { tone: 'muted', count: 0 },
    ]);
  });
});
