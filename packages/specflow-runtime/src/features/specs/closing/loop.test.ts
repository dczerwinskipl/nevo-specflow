import type { PublicClosing } from '@nevo/specflow-engine';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { createClosingLoop } from './loop';

const MINUTE = 60_000;

const closing = (operationId: string, change: Partial<PublicClosing> = {}): PublicClosing => ({
  operationId,
  specId: `spec-${operationId}`,
  step: 'waiting',
  isCancelling: false,
  startedAt: '2026-12-30T08:00:00.000Z',
  startedBy: 'owner',
  workspaceId: 'worktree',
  ...change,
});

const removal = (reason: NonNullable<PublicClosing['removal']>['reason'], attempt = 'first') =>
  closing('a', { step: 'worktree', removal: { attempt, ...(reason ? { reason } : {}) } });

/** The closings as the Engine records them; a look changes nothing unless a test says so. */
function project(...recorded: PublicClosing[]) {
  const closings = new Map(recorded.map((each) => [each.operationId, each]));
  const looks: string[] = [];
  const removals: string[] = [];
  const failures: unknown[] = [];
  const engine = {
    closings: () => Promise.resolve([...closings.values()]),
    onLook: (operationId: string): Promise<void> | void => void operationId,
  };
  const loop = createClosingLoop({
    closings: () => engine.closings(),
    async look(operationId, mayRemove) {
      looks.push(operationId);
      await engine.onLook(operationId);
      const now = closings.get(operationId);
      if (now?.step === 'worktree' && mayRemove(now)) {
        removals.push(operationId);
      }

      return now;
    },
    onFailure: (error, operationId) => failures.push([operationId, (error as Error).message]),
  });

  return { closings, looks, removals, failures, engine, loop };
}

const pass = (ms: number) => vi.advanceTimersByTimeAsync(ms);

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

describe('the closing loop', () => {
  it('looks at every closing at its start and once a minute, until none is left', async () => {
    const { closings, looks, loop } = project(closing('a'), closing('b'));
    loop.notice([closing('a')]);
    await pass(2 * MINUTE);
    expect(looks).toEqual([]);

    loop.start();
    await pass(0);
    expect(looks).toEqual(['a', 'b']);
    // Reading them does not bring a look forward.
    loop.notice([closing('a')]);
    await pass(MINUTE - 1);
    expect(looks).toHaveLength(2);
    await pass(1);
    expect(looks).toEqual(['a', 'b', 'a', 'b']);

    closings.clear();
    await pass(MINUTE);
    expect(looks).toHaveLength(4);
    expect(vi.getTimerCount()).toBe(0);

    // One that the CLI started.
    closings.set('c', closing('c'));
    loop.notice([closing('c')]);
    await pass(MINUTE);
    expect(looks.at(-1)).toBe('c');
    loop.stop();
    await pass(5 * MINUTE);
    expect(looks).toHaveLength(5);
  });

  it('looks 16 s after a cancel', async () => {
    const { looks, loop } = project(closing('a', { isCancelling: true }));
    loop.start();
    await pass(0);
    loop.lookAfterCancel('a');
    await pass(16_000);
    expect(looks).toEqual(['a', 'a']);
  });

  it('waits for a request that goes on with the same closing, and lets a request wait for a look', async () => {
    const { looks, engine, loop } = project(closing('a'), closing('b'));
    const order: string[] = [];
    const { promise, resolve: finish } = Promise.withResolvers<undefined>();
    const request = loop.alone('a', () => promise);
    loop.start();
    await pass(0);
    expect(looks).toEqual([]);

    engine.onLook = async (id) => {
      order.push(`look ${id}`);
      await new Promise((resolve) => setTimeout(resolve, 1_000));
      order.push(`looked at ${id}`);
    };

    finish(undefined);
    await request;
    await pass(1);
    const later = loop.alone('a', () => Promise.resolve(order.push('request')));
    await pass(2_000);
    await later;
    expect(order.filter((entry) => !entry.endsWith('b'))).toEqual([
      'look a',
      'looked at a',
      'request',
    ]);
    await expect(loop.alone('a', () => Promise.reject(new Error('refused')))).rejects.toThrow(
      'refused',
    );
    expect(await loop.alone('a', () => Promise.resolve('goes on'))).toBe('goes on');
  });

  it('tells a look that failed, and looks again', async () => {
    const { looks, failures, engine, loop } = project(closing('a'), closing('b'));
    engine.closings = () => Promise.reject(new Error('no journal'));
    loop.start();
    await pass(0);
    expect(failures).toEqual([[undefined, 'no journal']]);

    engine.closings = () => Promise.resolve([closing('a'), closing('b')]);
    engine.onLook = (id) => {
      if (id === 'a') {
        throw new Error('broken');
      }
    };

    await pass(MINUTE);
    expect(looks).toEqual(['a', 'b']);
    expect(failures.at(-1)).toEqual(['a', 'broken']);
    expect(loop.failedAt('a')).toEqual(expect.any(String));
    expect(loop.failedAt('b')).toBeUndefined();

    engine.onLook = () => undefined;

    await pass(MINUTE);
    expect(looks).toEqual(['a', 'b', 'a', 'b']);
    expect(loop.failedAt('a')).toBeUndefined();
  });

  it('leaves a worktree whose files need a decision alone', async () => {
    for (const reason of ['files-need-decision', 'worktree-changed'] as const) {
      const { looks, loop } = project(removal(reason));
      loop.start();
      await pass(3 * MINUTE);
      expect(looks).toEqual([]);
      expect(vi.getTimerCount()).toBe(0);
    }
  });

  it('removes a worktree at once, and again only when the last try stood still for five minutes', async () => {
    const fresh = project(closing('a', { step: 'worktree', removal: {} }));
    fresh.loop.start();
    await pass(0);
    expect(fresh.removals).toEqual(['a']);
    fresh.loop.stop();

    const { closings, removals, loop } = project(removal('files-in-use'));
    loop.start();
    await pass(4 * MINUTE);
    expect(removals).toEqual([]);
    // The CLI tries it meanwhile: it runs, or its process ended.
    closings.set('a', removal(undefined, 'second'));
    await pass(5 * MINUTE);
    expect(removals).toEqual([]);
    await pass(MINUTE);
    expect(removals).toEqual(['a']);
  });
});
