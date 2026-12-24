import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { openSessionStore, type SessionStore } from '../persistence/store';
import type { SessionDriver } from '../providers/driver';
import { createMockDriver } from '../providers/mock';
import { createSessionCoordinator, type SessionCoordinator } from './coordinator';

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

async function fixture() {
  root = await mkdtemp(join(tmpdir(), 'session-stopped-provider-'));
  let ends: typeof limited | typeof completed = completed;
  let account = 'account-a';
  let held: Promise<void> | undefined;
  const start = vi.fn<SessionDriver['start']>((invocation, emit) => ({
    done: (async () => {
      const outcome = ends;
      const wait = held;
      await emit({
        kind: 'correlation',
        providerSessionId: invocation.providerContext!.nativeSessionId,
      });
      await wait;
      await emit(outcome);
    })(),
    respond: () => Promise.resolve({ deliveredKeys: [] }),
  }));
  const driver: SessionDriver = {
    ...createMockDriver(),
    describe: () => ({ ...createMockDriver().describe(), providerId: 'controlled' }),
    validate: () => undefined,
    contextScope: () => account,
    start,
  };
  const store: SessionStore = await openSessionStore({ directory: root, projectId: 'project' });
  const sessions = createSessionCoordinator(store, driver, 'project', true, {
    kind: 'read-only',
    workspace: join(root, 'main'),
    temporaryRoot: root,
    workspaceIdentity: '1'.repeat(64),
  });
  runtime = sessions;
  const selection = { providerId: 'controlled', mode: 'read-only' as const };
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
    /** A Turn the provider ends on its own limit. */
    stop: async (sessionId: string) => {
      ends = limited;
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
    const { sessions, start, create, turn, ended, setHeld, stop } = await fixture();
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

    // It completes, which shows that the provider runs again.
    hold.resolve();
    await ended(running.sessionId, turnId);
    await expect(sessions.assertStartable('controlled')).resolves.toBeUndefined();
    expect((await sessions.providers())[0]).not.toHaveProperty('startHeld');
  });

  it('starts again under another account, or once a newer reading of the account shows room', async () => {
    const { sessions, store, create, turn, ended, setAccount, stop } = await fixture();
    const { sessionId } = await create();
    await stop(sessionId);

    setAccount('account-b');
    await expect(create()).resolves.toBeDefined();
    setAccount('account-a');
    await expect(create()).rejects.toMatchObject(unavailable);

    const observe = (account: string, used: string) =>
      store.call({
        op: 'provider-limits-observe',
        providerId: 'controlled',
        account,
        measurements: [
          {
            kind: 'measurement',
            metric: 'limits',
            sampleId: randomUUID(),
            value: {
              windows: [
                {
                  windowId: 'five',
                  scope: 'account',
                  unit: 'percent',
                  used,
                  windowSeconds: 18_000,
                },
              ],
            },
          },
        ],
        observedAt: new Date().toISOString(),
      });
    await observe('account-b', '10');
    await observe('account-a', '100');
    await expect(create()).rejects.toMatchObject(unavailable);
    // A refresh that failed says nothing about the limit.
    await store.call({
      op: 'provider-limits-failed',
      providerId: 'controlled',
      account: 'account-a',
    });
    await expect(create()).rejects.toMatchObject(unavailable);

    await observe('account-a', '40');
    const { turnId } = await sessions.start('actor', sessionId, turn());
    await ended(sessionId, turnId);
  });
});
