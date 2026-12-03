import { describe, expect, it } from 'vitest';
import { taskProgressParts } from './TaskProgress';

describe('the Task bar by state', () => {
  it('orders the Tasks done, in progress, ready, waiting, then cancelled and ended', () => {
    expect(
      taskProgressParts(
        { completed: 1, total: 11, cancelled: 1, ended: 1, onHold: 0 },
        { inProgress: 1, ready: 2 },
      ),
    ).toEqual([
      { tone: 'success', count: 1 },
      { tone: 'info', count: 1 },
      { tone: 'neutral', count: 2 },
      { tone: 'track', count: 7 },
      { tone: 'muted', count: 2 },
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
