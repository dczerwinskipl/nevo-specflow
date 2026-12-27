import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { createWaitingCommits } from './waiting-commits';

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

it('runs a commit again while it waits, also after a failed run, and then stops', async () => {
  const runs: string[] = [];
  let operation = true;
  const commits = createWaitingCommits((attemptId) => {
    runs.push(attemptId);
    if (runs.length === 1) {
      return Promise.reject(new Error('busy'));
    }

    if (operation) {
      commits.wait(attemptId);
    }

    return Promise.resolve();
  });
  expect(vi.getTimerCount()).toBe(0);

  commits.wait('a');
  await vi.advanceTimersByTimeAsync(120_000);
  expect(runs).toEqual(['a', 'a']);

  operation = false;
  await vi.advanceTimersByTimeAsync(60_000);
  expect(runs).toHaveLength(3);
  expect(vi.getTimerCount()).toBe(0);

  commits.wait('a');
  commits.stop();
  expect(vi.getTimerCount()).toBe(0);
});
