import type { PublicClosing } from '@nevo/specflow-engine';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { createClosingLoop } from './loop';
import { shownClosing } from './shown';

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
    onRemoval: (): Promise<void> | void => undefined,
  };
  const loop = createClosingLoop({
    closings: () => engine.closings(),
    async look(operationId, mayRemove) {
      looks.push(operationId);
      await engine.onLook(operationId);
      const now = closings.get(operationId);
      if (now?.step === 'worktree' && mayRemove(now)) {
        removals.push(operationId);
        await engine.onRemoval();
      }

      return closings.get(operationId);
    },
    onFailure: (error, operationId) => failures.push([operationId, (error as Error).message]),
  });

  return { closings, looks, removals, failures, engine, loop };
}

const pass = (ms: number) => vi.advanceTimersByTimeAsync(ms);

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

describe('the closing loop', () => {
  it('looks at every closing at its start and once a minute, whoever started it', async () => {
    const { closings, looks, loop } = project(closing('a'), closing('b'));
    await pass(2 * MINUTE);
    expect(looks).toEqual([]);

    loop.start();
    await pass(0);
    expect(looks).toEqual(['a', 'b']);
    await pass(MINUTE - 1);
    expect(looks).toHaveLength(2);
    await pass(1);
    expect(looks).toEqual(['a', 'b', 'a', 'b']);

    closings.clear();
    await pass(MINUTE);
    expect(looks).toHaveLength(4);

    // The CLI starts one, and nobody reads a page.
    closings.set('c', closing('c'));
    await pass(MINUTE);
    expect(looks.at(-1)).toBe('c');
    loop.stop();
    expect(vi.getTimerCount()).toBe(0);
    await pass(5 * MINUTE);
    expect(looks).toHaveLength(5);
  });

  it('looks at each one exactly when its wait for a first check ends, never before', async () => {
    const until = (ms: number) => ({ firstCheckUntil: new Date(Date.now() + ms).toISOString() });
    const { closings, looks, loop } = project(
      closing('a', until(3 * MINUTE - 20_000)),
      closing('b', until(3 * MINUTE - 5_000)),
    );
    loop.start();
    await pass(2 * MINUTE);
    looks.length = 0;

    await pass(40_000 - 1);
    expect(looks).toEqual([]);
    await pass(1);
    expect(looks).toEqual(['a']);
    await pass(15_000);
    expect(looks).toEqual(['a', 'b']);
    // The time is over, and the host still works it out: once a minute as before.
    await pass(5_000);
    expect(looks).toEqual(['a', 'b', 'a', 'b']);
    await pass(MINUTE);
    expect(looks).toHaveLength(6);

    // A new commit starts it anew, and a check that appears ends it.
    closings.set('a', closing('a', until(150_000)));
    closings.set('b', closing('b', until(150_000)));
    await pass(MINUTE);
    closings.set('b', closing('b'));
    await pass(MINUTE);
    looks.length = 0;
    await pass(30_000);
    expect(looks).toEqual(['a']);
    loop.stop();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('looks in time after a restart, and not before when the clock is set back', async () => {
    const at = new Date(Date.now() + 90_000).toISOString();
    const { looks, loop } = project(closing('a', { firstCheckUntil: at }));
    loop.start();
    await pass(MINUTE);
    expect(looks).toEqual(['a', 'a']);
    vi.setSystemTime(Date.now() - 10_000);
    await pass(30_000);
    expect(looks).toHaveLength(2);
    await pass(10_000);
    expect(looks).toHaveLength(3);
    loop.stop();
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
    // Once can be chance.
    expect(loop.failedAt('a')).toBeUndefined();
    await pass(MINUTE);
    expect(loop.failedAt('a')).toEqual(expect.any(String));
    expect(loop.failedAt('b')).toBeUndefined();

    engine.onLook = () => undefined;

    await pass(MINUTE);
    expect(looks).toEqual(['a', 'b', 'a', 'b', 'a', 'b']);
    expect(loop.failedAt('a')).toBeUndefined();
  });

  it('leaves a worktree whose files need a decision alone', async () => {
    for (const reason of ['files-need-decision', 'worktree-changed'] as const) {
      const { looks, loop } = project(removal(reason));
      loop.start();
      await pass(3 * MINUTE);
      expect(looks).toEqual([]);
      loop.stop();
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

  describe('says what became of the removal', () => {
    const { promise: endless } = Promise.withResolvers<undefined>();
    /** What a page that reads the journal now is told. */
    const said = (
      { closings, loop }: Pick<ReturnType<typeof project>, 'closings' | 'loop'>,
      read = closings.get('a')!,
    ) =>
      shownClosing(read, { seesRepository: true, isInterrupted: loop.isInterrupted(read) }).cleanup;

    it('cut off with a Runtime that stopped, until the loop tries again', async () => {
      const cutOff = project(removal(undefined));
      const { closings, engine, loop } = cutOff;
      expect(said(cutOff)).toBe('interrupted');
      loop.start();
      await pass(0);
      // The looks that let it rest do not work on it.
      const looks = Promise.withResolvers<undefined>();
      engine.onLook = () => looks.promise;

      await pass(MINUTE);
      expect(said(cutOff)).toBe('interrupted');
      looks.resolve(undefined);
      await pass(3 * MINUTE);
      expect(said(cutOff)).toBe('interrupted');

      engine.onRemoval = () => {
        closings.set('a', removal(undefined, 'second'));

        return endless;
      };

      await pass(2 * MINUTE);
      expect(cutOff.removals).toEqual(['a']);
      expect(said(cutOff)).toBeUndefined();
      loop.stop();
    });

    it('nothing before it began, nor while the loop works on it', async () => {
      const fresh = project(closing('a', { step: 'worktree' }));
      const { closings, engine, loop } = fresh;
      expect(said(fresh)).toBeUndefined();
      const ends = Promise.withResolvers<undefined>();
      engine.onRemoval = () => {
        closings.set('a', removal(undefined));

        return ends.promise;
      };

      loop.start();
      await pass(0);
      const read = closings.get('a')!;
      expect([read.removal, said(fresh)]).toEqual([{ attempt: 'first' }, undefined]);

      // It stops, and a page has read the journal just before.
      closings.set('a', removal('files-in-use'));
      ends.resolve(undefined);
      await pass(0);
      expect(said(fresh, read)).toBeUndefined();
      expect(said(fresh)).toBe('files-in-use');
      loop.stop();
    });

    it('nothing while a request works on it, and cut off when nothing was recorded', async () => {
      const cutOff = project(removal(undefined));
      const { closings, loop } = cutOff;
      expect(said(cutOff)).toBe('interrupted');
      const refused = loop.alone('a', () => Promise.reject(new Error('An agent works there.')));
      expect(said(cutOff)).toBeUndefined();
      await expect(refused).rejects.toThrow('An agent works there.');
      // The same try as before.
      expect(said(cutOff)).toBe('interrupted');

      await loop.alone('a', () =>
        Promise.resolve(void closings.set('a', removal(undefined, 'second'))),
      );
      expect(said(cutOff)).toBeUndefined();
      await pass(10_000);
      expect(said(cutOff)).toBe('interrupted');
    });

    it('cut off for one that only the CLI works on', () => {
      expect(said(project(removal(undefined, 'of the CLI')))).toBe('interrupted');
    });
  });
});
