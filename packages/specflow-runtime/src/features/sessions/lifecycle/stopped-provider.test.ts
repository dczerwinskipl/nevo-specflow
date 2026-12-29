import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { AccountLimitsReading } from '../persistence/protocol';
import { openSessionStore, type SessionStore } from '../persistence/store';
import type { SessionDriver } from '../providers/driver';
import type { SessionEffects } from './effects';
import { createMockDriver } from '../providers/mock';
import { createSessionCoordinator, type SessionCoordinator } from './coordinator';
import { limitStopsWithRoom } from './limit-stops';

const RESETS = '2099-01-01T00:00:00.000Z';
const limited = {
  kind: 'outcome' as const,
  outcome: 'failed' as const,
  error: {
    code: 'PROVIDER_FAILED' as const,
    message: 'Limit.',
    reason: 'provider-limit',
    limit: { kind: 'usage' as const, resetsAt: RESETS },
  },
};
/** The same stop, on a limit the provider named. */
const named = (limitId: string) => ({ ...limited, limitId });
/** A stop whose reset the provider does not tell (Codex): it holds nothing by itself. */
const withoutReset = {
  ...limited,
  error: { ...limited.error, limit: { kind: 'usage' as const } },
};
const completed = { kind: 'outcome' as const, outcome: 'completed' as const };
const unavailable = {
  code: 'PROVIDER_UNAVAILABLE',
  message: 'This agent is unavailable now.',
  details: { reason: 'agent-unavailable' },
};

let root = '';
let runtime: SessionCoordinator | undefined;
afterEach(async () => {
  await runtime?.close();
  runtime = undefined;
  if (root) {
    await rm(root, { recursive: true, force: true, maxRetries: 6, retryDelay: 100 });
  }
});

/** An Engine that grants every claim: a writing Turn settles through its managed invocation. */
const effects: SessionEffects = {
  admit: ({ workspace }) =>
    Promise.resolve({
      workspace,
      dispatch: () => Promise.resolve(),
      abandon: () => Promise.resolve(),
      unknown: () => Promise.resolve(),
      settle: () => Promise.resolve(),
    }),
  reconcile: () => Promise.resolve(undefined),
  settleStopped: () => Promise.reject(new Error('No claim is left open here.')),
};

async function fixture(mode: 'read-only' | 'workspace-write' = 'read-only') {
  root = await mkdtemp(join(tmpdir(), 'session-stopped-provider-'));
  let ends: typeof limited | ReturnType<typeof named> | typeof withoutReset | typeof completed =
    completed;
  let account = 'account-a';
  let held: Promise<void> | undefined;
  let reported: Readonly<Record<string, string>> | undefined;
  let answers: () => Promise<AccountLimitsReading> = () => Promise.reject(new Error('offline'));
  const binding = () => ({ accountScope: account, credentialGeneration: 'login' });
  const start = vi.fn<SessionDriver['start']>((invocation, emit) => {
    const outcome = ends;
    const wait = held;
    const done = (async () => {
      if (mode === 'workspace-write') {
        await invocation.recordProcess!({ platform: 'posix', groupId: 4242 });
        await invocation.beforeDispatch!();
      }

      await emit({
        kind: 'correlation',
        providerSessionId: invocation.providerContext!.nativeSessionId,
      });
      await wait;
      if (reported) {
        await emit({
          kind: 'measurement',
          metric: 'limits',
          sampleId: randomUUID(),
          value: {
            windows: Object.entries(reported).map(([windowId, used]) => ({
              windowId,
              scope: 'account',
              unit: 'percent',
              used,
              windowSeconds: 18_000,
            })),
          },
        });
      }

      await emit(outcome);
    })();

    return {
      done,
      settlement: done.then(() => ({
        process: 'stopped' as const,
        source: 'native-result' as const,
        result: outcome,
      })),
      respond: () => Promise.resolve({ deliveredKeys: [] }),
    };
  });
  const driver: SessionDriver = {
    ...createMockDriver(),
    supportsManagedWrites: true,
    describe: () => ({
      ...createMockDriver().describe(),
      providerId: 'controlled',
      modes: ['read-only', 'workspace-write'],
    }),
    validate: () => undefined,
    contextScope: () => account,
    limitHasRoom: (limitId, windows) => {
      const window = windows.find(({ windowId }) => windowId === limitId);

      return window && Number(window.used) < 100;
    },
    telemetry: {
      refreshableGroups: ['limits'],
      binding: () => Promise.resolve(binding()),
      checkedBinding: binding,
      refresh: () => Promise.reject(new Error('Not used here.')),
      readLimits: async () => [
        {
          kind: 'measurement',
          metric: 'limits',
          sampleId: randomUUID(),
          value: await answers(),
        },
      ],
    },
    start,
  };
  const open = async () => {
    const store: SessionStore = await openSessionStore({ directory: root, projectId: 'project' });
    const context = {
      kind: 'read-only' as const,
      workspace: join(root, 'main'),
      temporaryRoot: root,
      workspaceIdentity: '1'.repeat(64),
    };
    runtime = createSessionCoordinator(store, driver, 'project', true, context, effects);

    return { store, sessions: runtime };
  };

  const { store, sessions } = await open();
  /** The account's reading of the given windows, stored as an account refresh stores it. */
  const observe = async (
    of: string,
    windows: Readonly<Record<string, string>>,
    into: SessionStore = store,
  ) => {
    const measurements = [
      {
        kind: 'measurement' as const,
        metric: 'limits' as const,
        sampleId: randomUUID(),
        value: {
          windows: Object.entries(windows).map(([windowId, used]) => ({
            windowId,
            scope: 'account' as const,
            unit: 'percent' as const,
            used,
            windowSeconds: 18_000,
          })),
        },
      },
    ];
    const observedAt = new Date().toISOString();
    await into.call({
      op: 'provider-limits-observe',
      providerId: 'controlled',
      account: of,
      measurements,
      observedAt,
      endedLimitStops: await limitStopsWithRoom(into, 'controlled', driver, measurements),
    });
  };

  const selection = { providerId: 'controlled', mode };
  const create = (requestId: string = randomUUID()) =>
    sessions.create('actor', { requestId, ...selection });
  const turn = (requestId: string = randomUUID()) => ({ requestId, message: 'Work' });
  const ended = (sessionId: string, turnId: string) =>
    vi.waitFor(
      async () => expect((await sessions.turnEnding(sessionId, turnId)).ending).toBeDefined(),
      { timeout: 5000 },
    );

  return {
    sessions,
    store,
    start,
    create,
    turn,
    ended,
    setAccount: (next: string) => {
      account = next;
    },
    setHeld: (until: Promise<void> | undefined) => {
      held = until;
    },
    observe,
    /**
     * What the provider answers when it is asked for the account's limits; nothing: no answer.
     * `meanwhile` happens while it is asked.
     */
    answer: (
      windows?: Readonly<Record<string, string>>,
      extraUsage?: AccountLimitsReading['extraUsage'],
      meanwhile: () => Promise<void> = () => Promise.resolve(),
    ) => {
      answers = async () => {
        await meanwhile();

        return windows
          ? {
              windows: Object.entries(windows).map(([windowId, used]) => ({
                windowId,
                scope: 'account' as const,
                unit: 'percent' as const,
                used,
                windowSeconds: 18_000,
                resetsAt: RESETS,
              })),
              ...(extraUsage ? { extraUsage } : {}),
            }
          : Promise.reject(new Error('offline'));
      };
    },
    /** The Runtime stopped and started again on the same store. */
    restart: async () => {
      await sessions.close();

      return open();
    },
    /** The next Turn reports these windows before it ends as `outcome` says. */
    report: (windows: Readonly<Record<string, string>>) => {
      reported = windows;
    },
    /**
     * A Turn the provider ends on its own limit, `five` unless said otherwise; `''` names none, and
     * `no-reset` tells neither the limit nor its reset.
     */
    stop: async (sessionId: string, limitId = 'five') => {
      ends = limitId === 'no-reset' ? withoutReset : limitId ? named(limitId) : limited;
      const { turnId } = await sessions.start('actor', sessionId, turn());
      await ended(sessionId, turnId);
      ends = completed;
    },
  };
}

describe('a provider its own limit stopped', () => {
  it('starts no agent and makes no Session, and says only that it is unavailable', async () => {
    const { sessions, start, create, turn, stop } = await fixture();
    const [stopped, other] = [await create(), await create()];
    await stop(stopped.sessionId);

    for (const { sessionId } of [stopped, other]) {
      await expect(sessions.start('actor', sessionId, turn())).rejects.toMatchObject(unavailable);
    }

    await expect(create()).rejects.toMatchObject(unavailable);
    await expect(sessions.assertStartable('controlled')).rejects.toMatchObject(unavailable);
    await expect(sessions.assertStartable('another')).resolves.toBeUndefined();
    expect(start).toHaveBeenCalledTimes(1);
    expect((await sessions.providers())[0]).toMatchObject({
      readiness: 'ready',
      startHeld: { cause: 'provider-limit', until: RESETS },
    });
  });

  it('answers a repeated request and leaves a running Turn alone', async () => {
    const { sessions, start, create, turn, ended, setHeld, observe, stop } = await fixture();
    const createId = randomUUID();
    const running = await create(createId);
    const stopped = await create();
    const hold = Promise.withResolvers<void>();
    setHeld(hold.promise);
    const request = turn();
    const { turnId } = await sessions.start('actor', running.sessionId, request);
    await vi.waitFor(() => expect(start).toHaveBeenCalledTimes(1));
    setHeld(undefined);
    await stop(stopped.sessionId);

    await expect(sessions.start('actor', running.sessionId, request)).resolves.toEqual({ turnId });
    await expect(create(createId)).resolves.toEqual(running);
    expect((await sessions.snapshot(running.sessionId, 'actor')).activeTurn?.turnId).toBe(turnId);

    // It completes: it started before the stop, so that shows nothing about the limit.
    hold.resolve();
    await ended(running.sessionId, turnId);
    await expect(sessions.assertStartable('controlled')).rejects.toMatchObject(unavailable);
    await observe('account-a', { five: '40' });
    await expect(sessions.assertStartable('controlled')).resolves.toBeUndefined();
    expect((await sessions.providers())[0]).not.toHaveProperty('startHeld');
  });

  it('ends the stop of a Turn that may write by a reading, as of any other', async () => {
    const { sessions, start, create, turn, ended, observe, stop } =
      await fixture('workspace-write');
    const { sessionId } = await create();
    await stop(sessionId);
    expect(start.mock.calls[0]![0].executionContext.kind).toBe('workspace-write');
    await expect(create()).rejects.toMatchObject(unavailable);

    await observe('account-a', { week: '5' });
    await expect(create()).rejects.toMatchObject(unavailable);
    await observe('account-a', { five: '5' });
    const { turnId } = await sessions.start('actor', sessionId, turn());
    await ended(sessionId, turnId);
  });

  it('starts again under another account, or once a newer reading of the account shows room', async () => {
    const { sessions, store, create, turn, ended, setAccount, observe, stop } = await fixture();
    const { sessionId } = await create();
    await stop(sessionId);

    setAccount('account-b');
    await expect(create()).resolves.toBeDefined();
    setAccount('account-a');
    await expect(create()).rejects.toMatchObject(unavailable);

    await observe('account-b', { five: '10' });
    await observe('account-a', { five: '100' });
    await expect(create()).rejects.toMatchObject(unavailable);
    // A refresh that failed says nothing about the limit.
    await store.call({
      op: 'provider-limits-failed',
      providerId: 'controlled',
      account: 'account-a',
    });
    await expect(create()).rejects.toMatchObject(unavailable);

    await observe('account-a', { five: '40' });
    const { turnId } = await sessions.start('actor', sessionId, turn());
    await ended(sessionId, turnId);
  });

  it.each([
    ['of a limit the reading does not carry', 'model-weekly'],
    ['whose limit is not known', ''],
  ])('is not started by a reading of other limits, for a stop %s', async (_what, limitId) => {
    const { sessions, create, observe, stop } = await fixture();
    const { sessionId } = await create();
    await stop(sessionId, limitId);

    await observe('account-a', { five: '20' });
    await expect(sessions.assertStartable('controlled')).rejects.toMatchObject(unavailable);
  });

  it('stays held by one limit when a reading ends the stop of another', async () => {
    const { sessions, create, observe, stop } = await fixture();
    const [first, second] = [await create(), await create()];
    await stop(first.sessionId);
    await observe('account-a', { five: '20' });
    await expect(sessions.assertStartable('controlled')).resolves.toBeUndefined();
    await stop(second.sessionId, 'model-weekly');
    await expect(sessions.assertStartable('controlled')).rejects.toMatchObject(unavailable);
  });

  it.each([
    ['five', { five: '5' }, { five: '5', week: '100' }],
    ['week', { week: '5' }, { five: '100', week: '5' }],
    ['five', { five: '5', week: '100' }, { five: '100', week: '100' }],
  ])(
    'does not come back after a reading ended the stop of %s: %o, then %o',
    async (limitId, room, later) => {
      const { sessions, store, create, observe, stop, restart } = await fixture();
      const { sessionId } = await create();
      await stop(sessionId, limitId);
      await expect(sessions.assertStartable('controlled')).rejects.toMatchObject(unavailable);

      await observe('account-a', room);
      await expect(sessions.assertStartable('controlled')).resolves.toBeUndefined();
      await observe('account-a', later);
      await expect(sessions.assertStartable('controlled')).resolves.toBeUndefined();
      // The reading may also go missing or fail.
      await observe('account-a', {});
      await store.call({
        op: 'provider-limits-failed',
        providerId: 'controlled',
        account: 'account-a',
      });
      await expect(sessions.assertStartable('controlled')).resolves.toBeUndefined();

      const again = await restart();
      await expect(again.sessions.assertStartable('controlled')).resolves.toBeUndefined();
      await observe('account-a', later, again.store);
      await expect(again.sessions.assertStartable('controlled')).resolves.toBeUndefined();
    },
  );

  it('holds again for a new stop after the end', async () => {
    const { sessions, create, observe, stop } = await fixture();
    const { sessionId } = await create();
    await stop(sessionId);
    await observe('account-a', { five: '5' });
    await expect(sessions.assertStartable('controlled')).resolves.toBeUndefined();

    await stop(sessionId);
    await expect(sessions.assertStartable('controlled')).rejects.toMatchObject(unavailable);
  });

  it('still holds after the Runtime came back from another account', async () => {
    const { sessions, create, turn, ended, observe, setAccount, stop } = await fixture();
    await stop((await create()).sessionId);

    setAccount('account-b');
    const other = await create();
    const { turnId } = await sessions.start('actor', other.sessionId, turn());
    await ended(other.sessionId, turnId);
    await observe('account-b', { five: '5' });
    await expect(sessions.assertStartable('controlled')).resolves.toBeUndefined();

    setAccount('account-a');
    await expect(sessions.assertStartable('controlled')).rejects.toMatchObject(unavailable);
  });

  it('ends by the windows a running Turn reports, which started before the stop', async () => {
    const { sessions, create, turn, ended, setHeld, start, report, stop } = await fixture();
    const [running, stopped] = [await create(), await create()];
    const hold = Promise.withResolvers<void>();
    setHeld(hold.promise);
    const { turnId } = await sessions.start('actor', running.sessionId, turn());
    await vi.waitFor(() => expect(start).toHaveBeenCalledTimes(1));
    setHeld(undefined);
    await stop(stopped.sessionId);
    await expect(sessions.assertStartable('controlled')).rejects.toMatchObject(unavailable);

    report({ five: '5' });
    hold.resolve();
    await ended(running.sessionId, turnId);
    await expect(sessions.assertStartable('controlled')).resolves.toBeUndefined();
  });
});

describe('the check of a limit after the owner bought more usage', () => {
  const held = (sessions: SessionCoordinator) =>
    expect(sessions.assertStartable('controlled')).rejects.toMatchObject(unavailable);
  const startable = (sessions: SessionCoordinator) =>
    expect(sessions.assertStartable('controlled')).resolves.toBeUndefined();

  it('ends the stop when the limit has room again, as any reading does', async () => {
    const { sessions, create, stop, answer } = await fixture();
    await stop((await create()).sessionId);
    answer({ five: '0' });

    await expect(sessions.limitChecks.check('controlled')).resolves.toEqual({ state: 'clear' });
    await startable(sessions);
  });

  it('keeps the stop while the limit is reached and no usage was bought', async () => {
    const { sessions, create, stop, answer } = await fixture();
    await stop((await create()).sessionId);
    answer({ five: '100' }, 'off');
    const found = { state: 'limit', extraUsage: 'off', until: RESETS };

    await expect(sessions.limitChecks.check('controlled')).resolves.toEqual(found);
    // There is nothing to allow, and a repeated check asks the provider no second time.
    answer({ five: '0' });
    await expect(sessions.limitChecks.allow('controlled')).resolves.toEqual(found);
    await held(sessions);
  });

  it.each(['on', undefined] as const)(
    'starts with bought usage (%s) only after the owner allows it, until the next stop',
    async (extraUsage) => {
      const { sessions, create, stop, answer, restart } = await fixture();
      const { sessionId } = await create();
      await stop(sessionId);
      answer({ five: '100' }, extraUsage);
      const found = { state: 'limit', extraUsage: extraUsage ?? 'unknown', until: RESETS };
      const allowed = { state: 'allowed', until: RESETS };

      await expect(sessions.limitChecks.check('controlled')).resolves.toEqual(found);
      await held(sessions);
      await expect(sessions.limitChecks.allow('controlled')).resolves.toEqual(allowed);
      await startable(sessions);
      // Nothing is shown as available: the plan is used up as before.
      await expect(sessions.telemetry.providerLimits()).resolves.toMatchObject([
        { limits: { value: { windows: [{ used: '100' }] } }, allowed: { until: RESETS } },
      ]);

      const again = await restart();
      await expect(again.sessions.limitChecks.check('controlled')).resolves.toEqual(allowed);
      await startable(again.sessions);

      const { turnId } = await again.sessions.start('actor', sessionId, {
        requestId: randomUUID(),
        message: 'Work',
      });
      await vi.waitFor(async () =>
        expect((await again.sessions.turnEnding(sessionId, turnId)).ending).toBeDefined(),
      );
      await startable(again.sessions);
    },
  );

  it('holds again after the first stop', async () => {
    const { sessions, create, stop, answer } = await fixture();
    const { sessionId } = await create();
    await stop(sessionId);
    answer({ five: '100' }, 'on');
    await sessions.limitChecks.allow('controlled');
    await stop(sessionId);

    await held(sessions);
    const [account] = await sessions.telemetry.providerLimits();
    expect(account).not.toHaveProperty('allowed');
  });

  it.each(['before', 'during'] as const)(
    'offers no permission for a used up plan without bought usage, for a stop %s the check',
    async (when) => {
      const { sessions, create, stop, answer } = await fixture();
      const { sessionId } = await create();
      // The reading does not carry the limit of the first stop, and the second is newer than it.
      const stopped = () => stop(sessionId, when === 'before' ? 'model-weekly' : 'five');
      if (when === 'before') {
        await stopped();
      }

      answer({ five: '100' }, 'off', when === 'during' ? stopped : undefined);
      const found = { state: 'limit', extraUsage: 'off', until: RESETS };

      await expect(sessions.limitChecks.check('controlled')).resolves.toEqual(found);
      await expect(sessions.limitChecks.allow('controlled')).resolves.toEqual(found);
      await held(sessions);
    },
  );

  it.each(['five', 'no-reset'])(
    'allows nothing when a limit stopped a Turn during the check (%s)',
    async (limitId) => {
      const { sessions, create, stop, answer } = await fixture();
      const { sessionId } = await create();
      answer({ five: '100' }, 'on', () => stop(sessionId, limitId));

      await expect(sessions.limitChecks.allow('controlled')).resolves.toEqual({
        state: 'limit',
        extraUsage: 'on',
        until: RESETS,
      });
      const [account] = await sessions.telemetry.providerLimits();
      expect(account).not.toHaveProperty('allowed');
      await (limitId === 'five' ? held : startable)(sessions);
    },
  );

  it('takes the permission back for a stop without a reset, so the plan is used up again', async () => {
    const { sessions, create, stop, answer } = await fixture();
    const { sessionId } = await create();
    answer({ five: '100' }, 'on');
    await expect(sessions.limitChecks.allow('controlled')).resolves.toMatchObject({
      state: 'allowed',
    });
    await stop(sessionId, 'no-reset');

    const [account] = await sessions.telemetry.providerLimits();
    expect(account).not.toHaveProperty('allowed');
    await expect(sessions.limitChecks.check('controlled')).resolves.toMatchObject({
      state: 'limit',
    });
  });

  it('counts a permission only until it ends', async () => {
    const { sessions, store, answer } = await fixture();
    answer({ five: '100' }, 'on');
    await store.call({
      op: 'provider-limits-allow',
      providerId: 'controlled',
      account: 'account-a',
      at: '2020-01-01T00:00:00.000Z',
      until: '2020-01-02T00:00:00.000Z',
    });

    await expect(sessions.limitChecks.check('controlled')).resolves.toMatchObject({
      state: 'limit',
    });
    const [account] = await sessions.telemetry.providerLimits();
    expect(account).not.toHaveProperty('allowed');
  });

  it('allows a used up plan without a stop, which holds back automation only', async () => {
    const { sessions, answer } = await fixture();
    answer({ five: '100' }, 'on');

    await expect(sessions.limitChecks.allow('controlled')).resolves.toMatchObject({
      state: 'allowed',
    });
  });

  it('ends every stop of the account and leaves those of another', async () => {
    const { sessions, create, stop, answer, setAccount } = await fixture();
    await stop((await create()).sessionId);
    setAccount('account-b');
    const [first, second] = [await create(), await create()];
    await stop(first.sessionId, 'model-weekly');
    answer({ five: '20' }, 'off');
    // The reading does not carry the limit that stopped the agent, so it cannot deny anything.
    await expect(sessions.limitChecks.allow('controlled')).resolves.toMatchObject({
      state: 'allowed',
    });
    await startable(sessions);
    await expect(
      sessions.start('actor', second.sessionId, {
        requestId: randomUUID(),
        message: 'Work',
      }),
    ).resolves.toBeDefined();

    setAccount('account-a');
    await held(sessions);
  });

  it('changes nothing when the provider does not answer', async () => {
    const { sessions, create, stop, answer } = await fixture();
    await stop((await create()).sessionId);
    answer();

    await expect(sessions.limitChecks.check('controlled')).resolves.toEqual({ state: 'unchecked' });
    await expect(sessions.limitChecks.allow('controlled')).resolves.toEqual({ state: 'unchecked' });
    await held(sessions);
  });

  describe('withdrawn', () => {
    /** Allowed after a stop, with when; `used` is what the plan reads then. */
    async function allowed(used = '100') {
      const f = await fixture();
      const { sessionId } = await f.create();
      await f.stop(sessionId);
      f.answer({ five: used }, 'on');
      await f.sessions.limitChecks.allow('controlled');
      await startable(f.sessions);

      return { ...f, sessionId, at: await permission(f.sessions) };
    }

    const permission = async (sessions: SessionCoordinator) =>
      (await sessions.telemetry.providerLimits())[0]!.allowed?.at ?? '';
    const withdraw = (sessions: SessionCoordinator, at: string) =>
      sessions.limitChecks.withdraw('controlled', at);

    it('holds again as if never allowed, also after a restart, and may be allowed again', async () => {
      const { sessions, at, restart } = await allowed();
      await withdraw(sessions, at);
      await withdraw(sessions, at);
      await held(sessions);
      expect(await permission(sessions)).toBe('');
      await expect(sessions.limitChecks.check('controlled')).resolves.toEqual({
        state: 'limit',
        extraUsage: 'on',
        until: RESETS,
      });

      const again = await restart();
      await held(again.sessions);
      await expect(again.sessions.limitChecks.allow('controlled')).resolves.toMatchObject({
        state: 'allowed',
      });
      await startable(again.sessions);
    });

    it('leaves a newer permission', async () => {
      const { sessions, at } = await allowed();
      await withdraw(sessions, at);
      await sessions.limitChecks.allow('controlled');
      const newer = await permission(sessions);
      expect(newer > at).toBe(true);

      await withdraw(sessions, at);
      expect(await permission(sessions)).toBe(newer);
      await startable(sessions);
    });

    it('goes together with a new stop: whichever comes first, starts are held', async () => {
      const { sessions, sessionId, stop, at, setHeld, start } = await allowed();
      const hold = Promise.withResolvers<void>();
      setHeld(hold.promise);
      const stopped = stop(sessionId);
      await vi.waitFor(() => expect(start).toHaveBeenCalledTimes(2));
      hold.resolve();
      await Promise.all([stopped, withdraw(sessions, at)]);
      await held(sessions);
      expect(await permission(sessions)).toBe('');
    });

    it('stops no running Turn, whose end on bought usage does not show that the limit is over', async () => {
      const { sessions, create, turn, ended, setHeld, start, at, restart } = await allowed();
      const { sessionId } = await create();
      // One Turn ends while it is allowed, the other after the withdrawal.
      const { turnId: done } = await sessions.start('actor', sessionId, turn());
      await ended(sessionId, done);
      const hold = Promise.withResolvers<void>();
      setHeld(hold.promise);
      const { turnId } = await sessions.start('actor', sessionId, turn());
      await vi.waitFor(() => expect(start).toHaveBeenCalledTimes(3));

      await withdraw(sessions, at);
      await held(sessions);
      expect((await sessions.snapshot(sessionId, 'actor')).activeTurn?.turnId).toBe(turnId);
      hold.resolve();
      await ended(sessionId, turnId);
      await held(sessions);
      // The Turns are read again when the store is opened.
      await held((await restart()).sessions);
    });

    it.each(['before', 'after'] as const)(
      'does not hold for a limit a reading shows over %s it',
      async (when) => {
        const { sessions, observe, at } = await allowed();
        if (when === 'before') {
          await observe('account-a', { five: '10' });
        }

        await withdraw(sessions, at);
        if (when === 'after') {
          await held(sessions);
          await observe('account-a', { five: '10' });
        }

        await startable(sessions);
      },
    );

    it('takes back the permission that was read, also when the account changed since', async () => {
      const { sessions, setAccount, at } = await allowed();
      setAccount('account-b');
      await withdraw(sessions, at);
      setAccount('account-a');
      await held(sessions);
    });
  });
});
