import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { waitForOwnExit } from './termination';

describe('the wait for a process that closed its output', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  function waiting(exit = new Promise<void>(() => undefined), aborted = false) {
    const controller = new AbortController();
    if (aborted) {
      controller.abort('shutdown');
    }

    const ended = vi.fn();
    void waitForOwnExit(exit, 500, controller.signal).then(ended);

    return { controller, ended };
  }

  it.each(['shutdown', undefined])('ends at once on an abort during it (%s)', async (reason) => {
    const { controller, ended } = waiting();
    await vi.advanceTimersByTimeAsync(100);
    expect(ended).not.toHaveBeenCalled();
    controller.abort(reason);
    await vi.advanceTimersByTimeAsync(0);
    expect(ended).toHaveBeenCalledOnce();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('does not start after an abort', async () => {
    const { ended } = waiting(undefined, true);
    await vi.advanceTimersByTimeAsync(0);
    expect(ended).toHaveBeenCalledOnce();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('ends with the exit, else after its limit', async () => {
    const exited = waiting(Promise.resolve());
    await vi.advanceTimersByTimeAsync(0);
    expect(exited.ended).toHaveBeenCalledOnce();
    const running = waiting();
    await vi.advanceTimersByTimeAsync(499);
    expect(running.ended).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(running.ended).toHaveBeenCalledOnce();
  });
});
