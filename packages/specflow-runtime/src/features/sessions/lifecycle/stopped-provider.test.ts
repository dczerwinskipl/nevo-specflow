import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';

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
  let ends: typeof limited | ReturnType<typeof named> | typeof completed = completed;
  let account = 'account-a';
  let held: Promise<void> | undefined;
  let reported: Readonly<Record<string, string>> | undefined;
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
    limitHasRoom: (limitId, windows) =>
      windows.some(({ windowId, used }) => windowId === limitId && Number(used) < 100),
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
    /** The Runtime stopped and started again on the same store. */
    restart: async () => {
      await sessions.close();

      return open();
    },
    /** The next Turn reports these windows before it ends as `outcome` says. */
    report: (windows: Readonly<Record<string, string>>) => {
      reported = windows;
    },
    /** A Turn the provider ends on its own limit, `five` unless said otherwise; `''` names none. */
    stop: async (sessionId: string, limitId = 'five') => {
      ends = limitId ? named(limitId) : limited;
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
