import { mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { randomUUID } from 'node:crypto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createSessionCoordinator, type SessionCoordinator } from './coordinator';
import { openSessionStore, type SessionStore } from '../persistence/store';
import { SessionError } from '../errors';
import type { EventPublisher } from '../../../events';
import type { SessionEvents } from '../events';
import { createMockDriver, type MockScenario } from '../providers/mock';
import type { SessionDriver } from '../providers/driver';
import type { StoreCommand } from '../persistence/protocol';

let runtime: SessionCoordinator | undefined,
  directory = '';
// Real SQLite-backed store calls can exceed Vitest's 1000ms default waitFor budget on busy Windows CI runners.
const waitFor = <T>(callback: () => Promise<T> | T) => vi.waitFor(callback, { timeout: 5000 });
afterEach(async () => {
  await runtime?.close();
  runtime = undefined;
  if (directory) {
    await rm(directory, { recursive: true, force: true });
  }
});
async function setup(
  scenario?: MockScenario,
  driver?: SessionDriver,
  wrapStore?: (store: SessionStore) => SessionStore,
  events?: EventPublisher<SessionEvents>,
  web?: Parameters<typeof createSessionCoordinator>[12],
  association?: { specId: string; taskIds: string[]; origin: 'user' | 'workflow' },
  artifacts?: Parameters<typeof createSessionCoordinator>[11],
) {
  directory = await mkdtemp(join(tmpdir(), 'nevo-session-lifecycle-'));
  const store = await openSessionStore({ directory, projectId: 'project' });
  runtime = createSessionCoordinator(
    wrapStore?.(store) ?? store,
    driver ?? createMockDriver(scenario),
    'project',
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    events,
    artifacts,
    web,
  );

  return runtime.create(
    'actor',
    {
      requestId: randomUUID(),
      providerId: driver?.describe().providerId ?? 'mock',
      mode: 'read-only',
    },
    association,
  );
}

describe('Session coordinator', () => {
  it.each([
    { project: undefined, role: undefined, allowed: true },
    { project: true, role: true, allowed: true },
    { project: true, role: false, allowed: false },
    { project: false, role: undefined, allowed: false },
    // A role never switches on what the project switched off.
    { project: false, role: true, allowed: false },
    // A role that cannot be read could have switched it off.
    { project: true, role: 'unreadable', allowed: false },
  ])(
    'gives every Turn of a Session the web: $project, role $role: $allowed',
    async ({ project, role, allowed }) => {
      const mock = createMockDriver();
      const seen: unknown[] = [];
      const driver: SessionDriver = {
        ...mock,
        start(invocation, emit, signal) {
          seen.push([invocation.webAllowed, invocation.artifacts?.fetchImage !== undefined]);

          return mock.start(invocation, emit, signal);
        },
      };
      const association = { specId: randomUUID(), taskIds: [], origin: 'user' as const };
      const allowedFor = vi.fn(() =>
        role === 'unreadable' ? Promise.reject(new Error('no')) : Promise.resolve(role !== false),
      );
      const { sessionId } = await setup(
        undefined,
        driver,
        undefined,
        undefined,
        { ...(project === undefined ? {} : { enabled: project }), allowedFor },
        role === undefined ? undefined : association,
        {
          forTurn: ({ webAllowed }) => ({
            publish: vi.fn(),
            list: vi.fn(),
            read: vi.fn(),
            view: vi.fn(),
            ...(webAllowed === false ? {} : { fetchImage: vi.fn() }),
          }),
          sweep: () => Promise.resolve(),
        },
      );
      for (const turns of [1, 2]) {
        const { turnId } = await runtime!.start('actor', sessionId, {
          requestId: randomUUID(),
          message: 'Start',
        });
        await runtime!.turnEnded(turnId);
        await waitFor(() => expect(seen).toEqual(Array(turns).fill([allowed, allowed])));
      }

      if (role !== undefined && project !== false) {
        expect(allowedFor).toHaveBeenCalledWith({
          sessionId,
          specId: association.specId,
          origin: 'user',
        });
      }
    },
  );
  it('says how full the context of a Session is, only when its provider reported both numbers', async () => {
    let value: object | undefined;
    const { sessionId } = await setup(undefined, undefined, (store) => ({
      ...store,
      async call<T>(command: StoreCommand): Promise<T> {
        const result = await store.call<T>(command);

        // What the store recorded of the Session's last context observation.
        return command.op === 'telemetry' && value !== undefined
          ? { ...result, context: { status: 'available', freshness: 'stale', value } }
          : result;
      },
    }));
    expect(await runtime!.contextFill(sessionId)).toBeUndefined();

    value = { contextGeneration: 'a', occupiedTokens: 200 };
    expect(await runtime!.contextFill(sessionId)).toBeUndefined();

    value = { contextGeneration: 'a', occupiedTokens: 200, capacityTokens: 1000 };
    expect(await runtime!.contextFill(sessionId)).toEqual({
      occupiedTokens: 200,
      capacityTokens: 1000,
    });
    // A Session that cannot be read is no answer, never an error of the check.
    expect(await runtime!.contextFill(randomUUID())).toBeUndefined();
  });
  it('records a provider limit stop with its structured limit and reads it back as the Turn ending', async () => {
    const limit = { kind: 'usage' as const, resetsAt: '2026-12-15T18:00:00.000Z' };
    const { sessionId } = await setup(() =>
      Promise.resolve({
        kind: 'outcome' as const,
        outcome: 'failed' as const,
        error: { code: 'PROVIDER_FAILED', message: 'Limit.', reason: 'provider-limit', limit },
      }),
    );
    const { turnId } = await runtime!.start('actor', sessionId, {
      requestId: randomUUID(),
      message: 'Start',
    });
    await waitFor(async () =>
      expect(await runtime!.turnEnding(sessionId, turnId)).toEqual({
        session: true,
        ending: {
          outcome: 'failed',
          error: { code: 'PROVIDER_FAILED', message: 'Limit.', reason: 'provider-limit', limit },
        },
      }),
    );
    expect(
      (await runtime!.snapshot(sessionId, 'actor')).entries.find((e) => e.kind === 'outcome')
        ?.error,
    ).toMatchObject({ reason: 'provider-limit', limit });
    expect(await runtime!.turnEnding(sessionId, randomUUID())).toEqual({ session: true });
    expect(await runtime!.turnEnding(randomUUID(), turnId)).toEqual({ session: false });
  });
  it.each([
    ['claude-haiku-4-5', { reportedModel: 'claude-haiku-4-5' }],
    // No plain line of text: as if nothing was reported, and the Turn goes on.
    ['claude\nhaiku', {}],
    ['claude\u001b[31m', {}],
    ['claude\u2028haiku', {}],
  ])('keeps the model %j a provider said a Turn runs on, with its ending', async (model, kept) => {
    const { sessionId } = await setup(async (_invocation, emit) => {
      await emit({ kind: 'model', model });

      return { kind: 'outcome' as const, outcome: 'completed' as const };
    });
    const { turnId } = await runtime!.start('actor', sessionId, {
      requestId: randomUUID(),
      message: 'Start',
    });
    await waitFor(async () =>
      expect(await runtime!.turnEnding(sessionId, turnId)).toEqual({
        session: true,
        ...kept,
        ending: { outcome: 'completed' },
      }),
    );
  });
  it('names a provider its own limit stops until the reset, when one was reported', async () => {
    const resetsAt = '2099-01-01T00:00:00.000Z';
    const stopped = {
      kind: 'outcome' as const,
      outcome: 'failed' as const,
      error: {
        code: 'PROVIDER_FAILED' as const,
        message: 'Limit.',
        reason: 'provider-limit',
        limit: { kind: 'usage' as const, resetsAt },
      },
    };
    const withoutReset = {
      ...stopped,
      error: { ...stopped.error, limit: { kind: 'usage' as const } },
    };
    let ends: typeof stopped | typeof withoutReset = withoutReset;
    const { sessionId } = await setup(() => Promise.resolve(ends));
    const run = async () => {
      const { turnId } = await runtime!.start('actor', sessionId, {
        requestId: randomUUID(),
        message: 'Start',
      });
      await waitFor(async () =>
        expect((await runtime!.turnEnding(sessionId, turnId)).ending).toBeDefined(),
      );
    };

    const now = Date.now();

    expect(await runtime!.limitStops(now)).toEqual([]);
    // Nothing would ever end one without a reset: the next Turn starts.
    await run();
    expect(await runtime!.limitStops(now)).toEqual([]);
    ends = stopped;
    await run();
    expect(await runtime!.limitStops(now)).toEqual([
      { providerId: 'mock', at: expect.any(String) as string, resetsAt },
    ]);
    expect(await runtime!.limitStops(Date.parse(resetsAt))).toEqual([]);
  });
  it('records a Turn the Runtime shutdown stopped as interrupted with its own code, not as a stop request', async () => {
    const { sessionId } = await setup(async (_i, emit, _signal, question) => {
      await emit({ kind: 'work-open', key: 'q', workKind: 'interaction', title: 'Question' });
      const answer = question('q');
      await emit({
        kind: 'interaction',
        key: 'q',
        interaction: { kind: 'permission', prompt: 'Allow?', actionSummary: 'Synthetic action' },
      });
      await answer;
    });
    const { turnId } = await runtime!.start('actor', sessionId, {
      requestId: randomUUID(),
      message: 'Start',
    });
    await waitFor(async () =>
      expect((await runtime!.snapshot(sessionId, 'actor')).interaction).toBeDefined(),
    );
    await runtime!.close();
    runtime = undefined;
    const store = await openSessionStore({ directory, projectId: 'project' });
    try {
      expect(await store.call({ op: 'turn-ending', sessionId, turnId })).toMatchObject({
        session: true,
        ending: { outcome: 'interrupted', error: { code: 'RUNTIME_STOPPED' } },
      });
    } finally {
      await store.close();
    }
  });
  it('says once each that a Turn started, that its agent asks and that it ended, when the Session takes the next one', async () => {
    const seen: string[] = [];
    const said: unknown[] = [];
    const reads: Promise<unknown>[] = [];
    let sessionId = '';
    ({ sessionId } = await setup(
      async (_i, emit, _signal, question) => {
        await emit({ kind: 'work-open', key: 'q', workKind: 'interaction', title: 'Question' });
        const answer = question('q');
        await emit({
          kind: 'interaction',
          key: 'q',
          interaction: { kind: 'permission', prompt: 'Allow?', actionSummary: 'Synthetic action' },
        });
        await answer;
      },
      undefined,
      undefined,
      {
        emit: (type, event) => {
          said.push([type, event]);
          reads.push(
            runtime!
              .snapshot(sessionId, 'actor')
              .then(({ activeTurn, interaction }) =>
                seen.push(interaction ? 'asks' : activeTurn ? 'works' : 'free'),
              ),
          );
        },
      },
    ));
    const { turnId } = await runtime!.start('actor', sessionId, {
      requestId: randomUUID(),
      message: 'Start',
    });
    await waitFor(() => expect(seen).toContain('asks'));
    // The change of its Task the agent asks for: open pages read the Session again, and it asks.
    const { eventSeq } = await runtime!.snapshot(sessionId, 'actor');
    await runtime!.attemptChanged(sessionId, () => Promise.resolve(true), { sessionId, turnId });
    // One that found the change answered by then asks nobody; one that cannot read it fails nobody.
    await runtime!.attemptChanged(sessionId, () => Promise.resolve(false), { sessionId, turnId });
    await runtime!.attemptChanged(sessionId, () => Promise.reject(new Error('unreadable')));
    const { events } = await runtime!.store.call<{ events: { kind: string }[] }>({
      op: 'events',
      sessionId,
      after: eventSeq,
    });
    expect(events.map((event) => event.kind)).toContain('session');
    await runtime!.cancel('actor', sessionId, turnId, randomUUID());
    await waitFor(() => expect(seen).toContain('free'));
    await Promise.all(reads);
    const turn = { sessionId, turnId };
    expect(said).toEqual([
      ['session.turn-started', turn],
      ['session.turn-asks', turn],
      ['session.turn-asks', turn],
      ['session.turn-ended', { ...turn, outcome: 'cancelled' }],
    ]);
  });
  it.each(['before-commit', 'lost-acknowledgement'] as const)(
    'recovers a known terminal fact after transient storage pressure: %s',
    async (failure) => {
      const execution = vi.fn(() => Promise.resolve());
      const receipts: string[] = [];
      const { sessionId } = await setup(execution, undefined, (store) => ({
        ...store,
        call(command) {
          if (
            command.op === 'fact' &&
            command.fact.kind === 'outcome' &&
            command.fact.outcome === 'completed'
          ) {
            receipts.push(JSON.stringify(command));
            if (receipts.length === 1) {
              const reject = () =>
                Promise.reject(new SessionError('SESSION_STORE_BUSY', 'Transient pressure.'));

              return failure === 'before-commit' ? reject() : store.call(command).then(reject);
            }
          }

          return store.call(command);
        },
      }));
      const input = { requestId: randomUUID(), message: 'Execute once' };
      const admitted = await runtime!.start('actor', sessionId, input);
      await waitFor(async () =>
        expect((await runtime!.snapshot(sessionId, 'actor')).entries.at(-1)?.text.text).toBe(
          'completed',
        ),
      );
      // A committed outcome can be visible before the deliberately lost ACK
      // has triggered its bounded retry. Observe that separate boundary too.
      await waitFor(() => expect(receipts).toHaveLength(2));
      expect(receipts[1]).toBe(receipts[0]);
      expect(execution).toHaveBeenCalledTimes(1);
      expect(await runtime!.start('actor', sessionId, input)).toEqual(admitted);
      expect(execution).toHaveBeenCalledTimes(1);
      expect(
        (await runtime!.snapshot(sessionId, 'actor')).entries.filter(
          (entry) => entry.kind === 'outcome',
        ),
      ).toHaveLength(1);
    },
  );
  it('records uncertainty instead of inventing failure when a terminal fact cannot be persisted', async () => {
    let attempts = 0;
    let committed!: () => void;
    const lostCommitted = new Promise<void>((resolve) => {
      committed = resolve;
    });
    const { sessionId } = await setup(undefined, undefined, (store) => ({
      ...store,
      call<T>(command: StoreCommand): Promise<T> {
        if (command.op === 'fact' && command.fact.kind === 'outcome') {
          attempts++;

          return Promise.reject(
            new SessionError('SESSION_STORE_BUSY', 'Storage admission timed out.'),
          );
        }

        if (command.op === 'fact' && command.fact.kind === 'lost') {
          return store.call<T>(command).then((result) => {
            committed();

            return result;
          });
        }

        return store.call<T>(command);
      },
    }));
    await runtime!.start('actor', sessionId, { requestId: randomUUID(), message: 'Start' });
    await lostCommitted;
    expect((await runtime!.snapshot(sessionId, 'actor')).activeTurn?.state).toBe('unknown');
    expect(
      (await runtime!.snapshot(sessionId, 'actor')).entries.some((item) => item.kind === 'outcome'),
    ).toBe(false);
    expect(attempts).toBe(3);
  });
  it('preserves unknown when the acknowledgement of a committed lost fact disappears', async () => {
    let receipts = 0;
    const driver: SessionDriver = {
      ...createMockDriver(),
      start(_invocation, emit) {
        return {
          done: emit({ kind: 'lost', message: 'Execution cannot be confirmed.' }),
          respond: () => Promise.resolve({ deliveredKeys: [] }),
        };
      },
    };
    const { sessionId } = await setup(undefined, driver, (store) => ({
      ...store,
      call(command) {
        if (command.op === 'fact' && command.fact.kind === 'lost' && ++receipts === 1) {
          return store
            .call(command)
            .then(() =>
              Promise.reject(new SessionError('SESSION_STORE_BUSY', 'Acknowledgement lost.')),
            );
        }

        return store.call(command);
      },
    }));
    await runtime!.start('actor', sessionId, { requestId: randomUUID(), message: 'Start' });
    await waitFor(() => expect(receipts).toBe(2));
    const snapshot = await runtime!.snapshot(sessionId, 'actor');
    expect(snapshot.activeTurn?.state).toBe('unknown');
    expect(snapshot.entries.some((entry) => entry.kind === 'outcome')).toBe(false);
  });
  it('keeps admitted answers unconfirmed when native delivery fails and never resends a retry', async () => {
    const delivery = vi.fn(() => Promise.reject(new Error('Private stdin failure')));
    const base = createMockDriver(async (_invocation, emit, signal) => {
      await emit({ kind: 'work-open', key: 'q', workKind: 'interaction', title: 'Question' });
      await emit({
        kind: 'interaction',
        key: 'q',
        interaction: {
          kind: 'question',
          prompt: 'Continue?',
          allowText: true,
        },
      });
      await new Promise<void>((resolve) =>
        signal.addEventListener('abort', () => resolve(), { once: true }),
      );
    });
    const driver: SessionDriver = {
      ...base,
      start(...args) {
        return { ...base.start(...args), respond: delivery };
      },
    };
    const { sessionId } = await setup(undefined, driver);
    const { turnId } = await runtime!.start('actor', sessionId, {
      requestId: randomUUID(),
      message: 'Start',
    });
    await waitFor(async () =>
      expect((await runtime!.snapshot(sessionId, 'actor')).interaction).toBeDefined(),
    );
    const interaction = (await runtime!.snapshot(sessionId, 'actor')).interaction!;
    const input = {
      requestId: randomUUID(),
      kind: 'question' as const,
      answer: { optionIds: [], text: 'Yes' },
    };
    await runtime!.respond('actor', sessionId, interaction.interactionId, input);
    await runtime!.respond('actor', sessionId, interaction.interactionId, input);
    expect(delivery).toHaveBeenCalledTimes(1);
    expect((await runtime!.snapshot(sessionId, 'actor')).activeTurn?.state).toBe('unknown');
    const work = await runtime!.store.call<{ items: { state: string }[] }>({
      op: 'work',
      sessionId,
      turnId,
      actor: 'actor',
      limit: 40,
    });
    expect(work.items.map((item) => item.state)).not.toContain('completed');
  });
  it('keeps the stable reason of a launch refusal on the Turn error', async () => {
    const driver: SessionDriver = {
      ...createMockDriver(),
      validate: () => undefined,
      start() {
        throw new SessionError('PROVIDER_UNAVAILABLE', 'Could not check the settings.', {
          reason: 'claude-policy-check-failed',
        });
      },
    };
    const { sessionId } = await setup(undefined, driver);
    await runtime!.start('actor', sessionId, { requestId: randomUUID(), message: 'Start' });
    await waitFor(async () =>
      expect((await runtime!.snapshot(sessionId, 'actor')).entries.at(-1)?.error).toEqual({
        code: 'PROVIDER_FAILED',
        message: 'Could not check the settings.',
        reason: 'claude-policy-check-failed',
      }),
    );
  });
  it('refuses a selection its driver rejects before any Turn or dispatch is recorded', async () => {
    const commands: string[] = [];
    const refusal = new SessionError('MODEL_UNSUPPORTED', 'No auto mode for this model.', {
      reason: 'mode-model-unsupported',
    });
    const driver: SessionDriver = {
      ...createMockDriver(),
      validate: (selection) => {
        if (selection.providerModeId === 'auto') {
          throw refusal;
        }
      },
    };
    const { sessionId } = await setup(undefined, driver, (store) => ({
      ...store,
      call(command) {
        commands.push(command.op);

        return store.call(command);
      },
    }));
    await expect(
      runtime!.start('actor', sessionId, {
        requestId: randomUUID(),
        message: 'Refused',
        providerModeId: 'auto',
      }),
    ).rejects.toBe(refusal);
    expect(commands).not.toContain('start');
    expect(commands).not.toContain('dispatch-intent');
    const snapshot = await runtime!.snapshot(sessionId, 'actor');
    expect(snapshot.entries).toEqual([]);
    expect(snapshot.activeTurn).toBeUndefined();
  });
  it.each(['resolve', 'reject'] as const)(
    'preserves lost operation uncertainty when its handle later %ss',
    async (completion) => {
      let finish!: () => void;
      const completed = new Promise<void>((resolve) => {
        finish = resolve;
      });
      const driver: SessionDriver = {
        ...createMockDriver(),
        describe: () => ({ ...createMockDriver().describe(), providerId: 'claude' }),
        validate: () => undefined,
        start(_invocation, emit) {
          return {
            done: (async () => {
              await emit({ kind: 'lost', message: 'Transport connection lost.' });
              await completed;
              if (completion === 'reject') {
                throw new Error('Private native error');
              }
            })(),
            respond: () => Promise.resolve({ deliveredKeys: [] }),
          };
        },
      };
      const { sessionId } = await setup(undefined, driver);
      await runtime!.start('actor', sessionId, { requestId: randomUUID(), message: 'Start' });
      await waitFor(async () =>
        expect((await runtime!.snapshot(sessionId, 'actor')).activeTurn?.state).toBe('unknown'),
      );
      finish();
      await runtime!.close();
      runtime = undefined;
      const store = await openSessionStore({ directory, projectId: 'project' });
      try {
        const result = await store.call<{
          snapshot: { activeTurn?: { state: string }; entries: { kind: string }[] };
        }>({ op: 'snapshot', sessionId, actor: 'actor' });
        expect(result.snapshot.activeTurn?.state).toBe('unknown');
        expect(result.snapshot.entries.some((entry) => entry.kind === 'outcome')).toBe(false);
      } finally {
        await store.close();
      }
    },
  );
  it('answers a live permission once without granting any filesystem capability', async () => {
    const observed = vi.fn();
    const { sessionId } = await setup(async (invocation, emit, _signal, question) => {
      expect(invocation.executionContext).toEqual({ kind: 'no-effects' });
      await emit({
        kind: 'work-open',
        key: 'permission',
        workKind: 'interaction',
        title: 'Permission',
      });
      const answer = question('permission');
      await emit({
        kind: 'interaction',
        key: 'permission',
        interaction: {
          kind: 'permission',
          prompt: 'Continue the simulation?',
          actionSummary: 'No external effects',
        },
      });
      observed(await answer);
    });
    await runtime!.start('actor', sessionId, { requestId: randomUUID(), message: 'Run' });
    await waitFor(async () =>
      expect((await runtime!.snapshot(sessionId, 'actor')).interaction?.kind).toBe('permission'),
    );
    const interaction = (await runtime!.snapshot(sessionId, 'actor')).interaction!;
    const input = {
      kind: 'permission' as const,
      requestId: randomUUID(),
      decision: 'deny' as const,
    };
    await runtime!.respond('actor', sessionId, interaction.interactionId, input);
    await runtime!.respond('actor', sessionId, interaction.interactionId, input);
    await waitFor(() => expect(observed).toHaveBeenCalledExactlyOnceWith(input));
  });
  it('persists default no-effect conversation and deduplicates completed requests', async () => {
    const { sessionId } = await setup(),
      input = { requestId: randomUUID(), message: 'Hello' };
    const start = await runtime!.start('actor', sessionId, input);
    await waitFor(async () =>
      expect((await runtime!.snapshot(sessionId, 'actor')).activeTurn).toBeUndefined(),
    );
    expect(await runtime!.start('actor', sessionId, input)).toEqual(start);
    const snap = await runtime!.snapshot(sessionId, 'actor');
    expect(snap.entries.filter((e) => e.kind === 'answer').map((e) => e.text.text)).toEqual([
      'Mock response: Hello',
    ]);
    expect(snap.entries.at(-1)?.text.text).toBe('completed');
  });
  it('resolves a live question once and continues its same Turn', async () => {
    const { sessionId } = await setup(async (_i, emit, _signal, question) => {
      await emit({ kind: 'work-open', key: 'q', workKind: 'interaction', title: 'Question' });
      const answer = question('q');
      await emit({
        kind: 'interaction',
        key: 'q',
        interaction: { kind: 'question', prompt: 'Choose', allowText: true },
      });
      await answer;
      await emit({ kind: 'text', key: 'answer', channel: 'answer', text: 'Answered' });
    });
    const { turnId } = await runtime!.start('actor', sessionId, {
      requestId: randomUUID(),
      message: 'Hello',
    });
    await waitFor(async () =>
      expect((await runtime!.snapshot(sessionId, 'actor')).interaction).toBeDefined(),
    );
    const i = (await runtime!.snapshot(sessionId, 'actor')).interaction!;
    const input = {
      requestId: randomUUID(),
      kind: 'question' as const,
      answer: { optionIds: [], text: 'Yes' },
    };
    expect(await runtime!.respond('actor', sessionId, i.interactionId, input)).toEqual({
      turnId,
      interactionId: i.interactionId,
    });
    expect(await runtime!.respond('actor', sessionId, i.interactionId, input)).toEqual({
      turnId,
      interactionId: i.interactionId,
    });
    await waitFor(async () =>
      expect((await runtime!.snapshot(sessionId, 'actor')).activeTurn).toBeUndefined(),
    );
    await expect(
      runtime!.respond('actor', sessionId, i.interactionId, { ...input, requestId: randomUUID() }),
    ).rejects.toMatchObject({ code: 'INTERACTION_EXPIRED' });
  });
  it('cancels a waiting provider without cancelling a later Turn', async () => {
    const { sessionId } = await setup(async (_i, emit, _signal, question) => {
      await emit({ kind: 'work-open', key: 'q', workKind: 'interaction', title: 'Permission' });
      const answer = question('q');
      await emit({
        kind: 'interaction',
        key: 'q',
        interaction: { kind: 'permission', prompt: 'Allow?', actionSummary: 'Synthetic action' },
      });
      await answer;
    });
    const { turnId } = await runtime!.start('actor', sessionId, {
      requestId: randomUUID(),
      message: 'Hello',
    });
    await waitFor(async () =>
      expect((await runtime!.snapshot(sessionId, 'actor')).interaction).toBeDefined(),
    );
    const key = randomUUID();
    await runtime!.cancel('actor', sessionId, turnId, key);
    await waitFor(async () =>
      expect((await runtime!.snapshot(sessionId, 'actor')).activeTurn).toBeUndefined(),
    );
    expect((await runtime!.snapshot(sessionId, 'actor')).entries.at(-1)?.text.text).toBe(
      'cancelled',
    );
    expect((await runtime!.turnEnding(sessionId, turnId)).ending).toEqual({
      outcome: 'cancelled',
      stopRequested: true,
    });
    await runtime!.start('actor', sessionId, { requestId: randomUUID(), message: 'Next' });
    await runtime!.cancel('actor', sessionId, turnId, key);
    expect((await runtime!.snapshot(sessionId, 'actor')).activeTurn?.turnId).not.toBe(turnId);
  });
});

describe('an owner message written into a running Turn', () => {
  it('records it as the owner request where it was delivered, its id the message id, then runs its reader, once', async () => {
    const gate = Promise.withResolvers<void>();
    const mock = createMockDriver(async (_invocation, emit) => {
      await emit({ kind: 'work-open', key: 'c', workKind: 'commentary', title: 'Reading' });
      await emit({ kind: 'text', key: 'c', channel: 'commentary', text: 'Reading the plan.' });
      await emit({ kind: 'work-update', key: 'c', state: 'completed' });
      await gate.promise;
      await emit({
        kind: 'text',
        key: 'answer',
        channel: 'answer',
        text: 'Done, transactionally.',
      });
    });
    const order: string[] = [];
    const driver: SessionDriver = {
      ...mock,
      supportsTurnInput: true,
      start(invocation, emit, signal) {
        const operation = mock.start(invocation, emit, signal);

        return {
          ...operation,
          // The provider delivers it at once and says so, twice (a repeated echo).
          input: async (message) => {
            await emit({ kind: 'owner-message', key: message.messageId, text: message.text });
            await emit({ kind: 'owner-message', key: message.messageId, text: message.text });
          },
        };
      },
    };
    const { sessionId } = await setup(undefined, driver);
    const { turnId } = await runtime!.start('actor', sessionId, {
      requestId: randomUUID(),
      message: 'Write the migration',
    });
    await waitFor(async () =>
      expect((await runtime!.snapshot(sessionId, 'actor')).entries.at(-1)?.kind).toBe('commentary'),
    );

    expect(runtime!.acceptsTurnInput('mock')).toBe(true);
    const ended = runtime!.turnEnded(turnId);
    const messageId = randomUUID();
    const origin = {
      kind: 'specflow-task-change-answer' as const,
      proposalId: randomUUID(),
      taskId: 'api',
      answer: 'allowed' as const,
    };
    await runtime!.deliver(
      sessionId,
      turnId,
      { messageId, text: 'It must be transactional.', origin },
      async () => {
        order.push(`entry first: ${String(await runtime!.hasEntry(sessionId, messageId))}`);
      },
    );
    gate.resolve();
    expect(await ended).toEqual({ stopped: false });

    const entries = (await runtime!.snapshot(sessionId, 'actor')).entries;
    expect(entries.map((entry) => [entry.kind, entry.text.text])).toEqual([
      ['request', 'Write the migration'],
      ['commentary', 'Reading the plan.'],
      ['request', 'It must be transactional.'],
      ['answer', 'Done, transactionally.'],
      ['outcome', 'completed'],
    ]);
    expect(order).toEqual(['entry first: true']);
    expect(entries.find((entry) => entry.id === messageId)).toMatchObject({
      kind: 'request',
      delivery: 'delivered',
      origin,
    });
    // The Turn ended: it takes no more input.
    await expect(
      runtime!.deliver(sessionId, turnId, { messageId: randomUUID(), text: 'late' }, () =>
        Promise.resolve(),
      ),
    ).rejects.toMatchObject({ code: 'TURN_CONFLICT', details: { reason: 'turn-input-closed' } });
  });
});
