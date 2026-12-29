import { afterEach, describe, expect, it, vi } from 'vitest';

import { createEventBus } from '../../events';
import type { RequestAuthorization } from '../auth';
import type { SessionEvents } from '../sessions';
import { handleSessionEvents } from './handlers';
import { createAutomationLoop } from './loop';
import { createStartQueue } from './start-queue';
import { files, noDecisions, record, untilCleanup, world } from './world.test-support';

const soon = () => new Promise((resolve) => setTimeout(resolve, 20));

/**
 * Specifications in one checkout. As in the real Runtime, a start answers before its Turn takes the
 * checkout, and a Turn that finds it taken then fails with its attempt recorded.
 */
function setup(specIds: readonly string[]) {
  const worlds = new Map(specIds.map((specId) => [specId, world(['only'], specId)]));
  const of = (specId: string) => worlds.get(specId)!;
  const events = createEventBus<SessionEvents>({ onFailure: ({ error }) => failures.push(error) });
  const failures: unknown[] = [];
  const admissions = new Map<string, Promise<void>>();
  let holder: string | undefined;
  const loop = untilCleanup(
    createAutomationLoop({
      store: files(),
      views: (specId) => Promise.resolve(of(specId).view()),
      agents: {
        async check({ specId }, authz) {
          const checked = await of(specId).agents.check(
            { kind: 'task', specId, taskId: 'a' },
            authz,
          );
          const free = holder === undefined;
          await soon();

          return free
            ? checked
            : { ...checked, agent: { kind: 'unavailable', reason: 'checkout-busy' } };
        },
        async startAgentStepExecution(request) {
          const { specId } = request.subject;
          await of(specId).agents.startAgentStepExecution(request);
          admissions.set(
            specId,
            soon().then(() => {
              if (holder === undefined) {
                holder = specId;
              } else {
                of(specId).attempts.at(-1)!.turn = { end: { cause: 'failed' } };
              }
            }),
          );
          events.emit('session.turn-started', { sessionId: specId, turnId: specId, specId });

          return { turnId: specId } as never;
        },
        turnAdmitted: (turnId) => admissions.get(turnId)!,
        turnActivity: (subject, options) =>
          of(subject.specId).agents.turnActivity(subject, options),
        startedBy: async (attemptId, requestId) =>
          (
            await Promise.all(
              [...worlds.values()].map(({ agents }) => agents.startedBy(attemptId, requestId)),
            )
          ).some(Boolean),
        refusal: () => undefined,
      },
      decisions: noDecisions,
      changesDigest: () => Promise.resolve('some'),
      gitOperation: () => Promise.resolve(undefined),
      authorizePrincipal: () => ({ can: () => true }) as unknown as RequestAuthorization,
      onFailure: (_specId, error) => failures.push(error),
    }),
  );
  handleSessionEvents(events, () => loop);

  return {
    failures,
    loop,
    attempts: (specId: string) => of(specId).attempts,
    set: (specId: string) =>
      loop.set(specId, { state: 'on', tasks: ['a'], expectedRevision: 0 }, 'someone'),
    standing: async (specId: string) => (await record(specId)).standing,
    /** The agent that has the checkout finishes and gives it back. */
    endTurn() {
      const specId = holder!;
      holder = undefined;
      of(specId).finish();
      events.emit('session.turn-ended', {
        sessionId: specId,
        turnId: specId,
        specId,
        outcome: 'completed',
      });
    },
    /** Waits until one of these works and the other waits for the checkout; answers in that order. */
    async oneWorks(...pair: readonly [string, string]): Promise<readonly [string, string]> {
      const found = await vi.waitFor(async () => {
        expect(holder).toBeDefined();
        const waits = pair.find((specId) => specId !== holder)!;
        expect(await this.standing(holder!)).toMatchObject({ kind: 'running' });
        expect(await this.standing(waits)).toMatchObject({
          kind: 'waiting',
          cause: 'checkout-busy',
        });

        return [holder!, waits] as const;
      });
      expect(this.attempts(found[0])).toMatchObject([{ turn: 'working' }]);
      expect(this.attempts(found[1])).toEqual([]);

      return found;
    },
  };
}

describe('two Specifications in one checkout', () => {
  it('switched on at once: one starts, the other waits and goes on after it', async () => {
    const f = setup(['one', 'two']);
    await Promise.all([f.set('one'), f.set('two')]);
    void f.loop.lookAtAll();
    const [, waits] = await f.oneWorks('one', 'two');

    f.endTurn();
    await vi.waitFor(() => expect(f.attempts(waits)).toMatchObject([{ turn: 'working' }]));
    // The standing is written after the attempt.
    await vi.waitFor(async () =>
      expect(await f.standing(waits)).toMatchObject({ kind: 'running' }),
    );
    expect(f.failures).toEqual([]);
  });

  it('waiting for a third one: only one of them starts when its Turn ends', async () => {
    const f = setup(['third', 'one', 'two']);
    await f.set('third');
    await f.loop.look('third');
    await Promise.all([f.set('one'), f.set('two')]);
    await f.loop.lookAtAll();
    expect(await f.standing('one')).toMatchObject({ cause: 'checkout-busy' });
    expect(await f.standing('two')).toMatchObject({ cause: 'checkout-busy' });

    f.endTurn();
    const [, waits] = await f.oneWorks('one', 'two');
    f.endTurn();
    await vi.waitFor(() => expect(f.attempts(waits)).toMatchObject([{ turn: 'working' }]));
    expect(f.failures).toEqual([]);
  });

  it('a pause does not wait for the start of the other', async () => {
    const f = setup(['one', 'two']);
    await Promise.all([f.set('one'), f.set('two')]);
    const looking = f.loop.lookAtAll();
    await f.loop.set('two', { state: 'paused', tasks: ['a'], expectedRevision: 1 }, 'someone');
    expect(f.attempts('one')).toEqual([]);
    await looking;
    expect(f.attempts('one')).toMatchObject([{ turn: 'working' }]);
    expect(f.attempts('two')).toEqual([]);
  });
});

describe('the queue of starts', () => {
  const stopping = new AbortController();
  const never = () => new Promise<never>(() => undefined);
  afterEach(() => vi.useRealTimers());

  it('goes on after a start that failed, and waits for what a start took', async () => {
    const inTurn = createStartQueue(stopping.signal);
    const held = Promise.withResolvers<void>();
    const order: string[] = [];
    const failed = inTurn(() => Promise.reject(new Error('refused')));
    const first = inTurn((hold) => {
      hold(held.promise);

      return Promise.resolve(order.push('first'));
    });
    const second = inTurn(() => Promise.resolve(order.push('second')));
    await expect(failed).rejects.toThrow('refused');
    await first;
    await soon();
    expect(order).toEqual(['first']);
    held.reject(new Error('its Turn ended'));
    await second;
    expect(order).toEqual(['first', 'second']);
  });

  it.each<[string, Parameters<ReturnType<typeof createStartQueue>>[0]]>([
    ['whose work hangs', never],
    [
      'whose Turn never takes the checkout',
      (hold) => {
        hold(never());

        return Promise.resolve();
      },
    ],
  ])('lets the next one go after a while when there is a start %s', async (_name, work) => {
    vi.useFakeTimers();
    const inTurn = createStartQueue(stopping.signal, 1000);
    const next = vi.fn(() => Promise.resolve());
    void inTurn(work);
    void inTurn(next);
    await vi.advanceTimersByTimeAsync(999);
    expect(next).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(next).toHaveBeenCalledOnce();
  });

  it('lets nothing wait or begin once the Runtime stops', async () => {
    const stop = new AbortController();
    const inTurn = createStartQueue(stop.signal);
    const next = vi.fn(() => Promise.resolve('done'));
    void inTurn(never);
    const waiting = inTurn(next);
    stop.abort();
    expect(await waiting).toBeUndefined();
    expect(await inTurn(next)).toBeUndefined();
    expect(next).not.toHaveBeenCalled();
  });
});
