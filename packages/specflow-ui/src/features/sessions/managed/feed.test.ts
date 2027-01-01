import { describe, expect, it, vi } from 'vitest';
import { HttpClientError, type HttpRequestClient } from '@nevo/http-client';
import {
  artifactAddress,
  type SessionChange,
  type SessionSnapshot,
} from '@nevo/specflow-contracts/sessions';
import { ApiError } from '../../../api';
import { createManagedSessionsApi, type ManagedSessionsApi } from './api';
import { answerMessage } from './artifacts/answer/answerMessage';
import { createSessionFeed, type FeedState, type SessionFeed } from './feed';

const snapshot = {
  session: { sessionId: 'session' },
  eventSeq: 0,
  revision: 0,
  entries: [],
  history: { hasOlder: false },
} as unknown as SessionSnapshot;
function setup() {
  const data = new Map<string, string>();
  const storage = {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => {
      data.set(key, value);
    },
    removeItem: (key: string) => {
      data.delete(key);
    },
  };
  const start = vi
    .fn()
    .mockRejectedValueOnce(new Error('Lost acknowledgement'))
    .mockResolvedValue({ turnId: 'turn' });
  const api = {
    snapshot: vi.fn().mockResolvedValue(snapshot),
    selectMode: vi.fn((_id: string, input: { mode: string; providerModeId: string }) =>
      Promise.resolve({
        session: { ...snapshot.session, mode: input.mode, providerModeId: input.providerModeId },
      }),
    ),
    start,
    async *watch(_id: string, _after: number, signal: AbortSignal) {
      await new Promise<void>((resolve) =>
        signal.addEventListener('abort', () => resolve(), { once: true }),
      );
      yield undefined;
    },
  } as unknown as ManagedSessionsApi;

  return { storage, api, start };
}

const shown = (state: FeedState) => state.outgoing.map(({ entry }) => entry.text.text);

describe('Session feed operation lifetime', () => {
  it('rechecks external login and reloads availability without replaying a retained request', async () => {
    const { storage, api, start } = setup();
    const providers = vi.fn<ManagedSessionsApi['providers']>().mockResolvedValue({ items: [] });
    api.providers = providers;
    const feed = createSessionFeed(api, 'session', 'actor', storage);
    feed.setDraft('Explicit user intent');
    await feed.send();
    const pending = feed.getSnapshot().pending;
    await feed.recheckProvider();
    await vi.waitFor(() => expect(feed.getSnapshot().connection).toBe('connected'));
    expect(providers).toHaveBeenCalledOnce();
    // Read for this Session, which its manager may do without session.create.
    expect(providers.mock.calls[0]![0]).toEqual({ sessionId: 'session' });
    expect(start).toHaveBeenCalledOnce();
    expect(feed.getSnapshot().pending).toEqual(pending);
    expect(feed.getSnapshot().draft).toBe('Explicit user intent');
    await feed.send();
    expect(start.mock.calls[1]).toEqual(start.mock.calls[0]);
    feed.disconnect();
  });
  it.each([
    ['unavailable', true, 1],
    ['ready', true, 0],
    ['unavailable', false, 0],
  ] as const)(
    'rechecks the provider when a Turn ends with it %s (manage %s) and reloads the Session',
    async (readiness, manage, rechecks) => {
      const { storage, api } = setup();
      const session = { ...snapshot.session, readiness, capabilities: { manage } };
      const recovered = { ...snapshot, eventSeq: 1, session: { ...session, readiness: 'ready' } };
      const snapshotRead = vi
        .fn<ManagedSessionsApi['snapshot']>()
        .mockResolvedValueOnce(snapshot)
        .mockResolvedValue(recovered as unknown as SessionSnapshot);
      api.snapshot = snapshotRead;
      const providers = vi.fn<ManagedSessionsApi['providers']>().mockResolvedValue({ items: [] });
      api.providers = providers;
      let streamed = false;
      api.watch = async function* (_id, _after, signal) {
        if (!streamed) {
          streamed = true;
          yield {
            sessionId: 'session',
            eventSeq: 1,
            kind: 'turn',
            changes: {
              turn: {
                turnId: 'turn',
                state: 'terminal',
                outcome: 'interrupted',
                revision: 3,
                createdAt: 'now',
                updatedAt: 'now',
                completedAt: 'now',
                userMessage: { text: 'request', complete: true },
              },
              projection: {
                session,
                activeTurn: null,
                currentActivity: null,
                interaction: null,
              },
            },
          } as unknown as SessionChange;
        }

        await new Promise<void>((resolve) =>
          signal.addEventListener('abort', () => resolve(), { once: true }),
        );
      };

      const feed = createSessionFeed(api, 'session', 'actor', storage);
      feed.connect();
      try {
        await vi.waitFor(() => expect(feed.getSnapshot().snapshot?.eventSeq).toBe(1));
        if (rechecks) {
          await vi.waitFor(() =>
            expect(feed.getSnapshot().snapshot?.session.readiness).toBe('ready'),
          );
        }

        expect(providers).toHaveBeenCalledTimes(rechecks);
        expect(snapshotRead).toHaveBeenCalledTimes(1 + rechecks);
      } finally {
        feed.disconnect();
      }
    },
  );
  it('rechecks once when a later session event turns an idle provider unavailable', async () => {
    const { storage, api } = setup();
    const ready = { ...snapshot.session, readiness: 'ready', capabilities: { manage: true } };
    const unavailable = { ...ready, readiness: 'unavailable' };
    const projection = (session: unknown) => ({
      session,
      activeTurn: null,
      currentActivity: null,
      interaction: null,
    });
    const snapshotRead = vi
      .fn<ManagedSessionsApi['snapshot']>()
      .mockResolvedValueOnce(snapshot)
      .mockResolvedValue({
        ...snapshot,
        eventSeq: 3,
        session: ready,
      } as unknown as SessionSnapshot);
    api.snapshot = snapshotRead;
    const providers = vi.fn<ManagedSessionsApi['providers']>().mockResolvedValue({ items: [] });
    api.providers = providers;
    let streamed = false;
    api.watch = async function* (_id, _after, signal) {
      if (!streamed) {
        streamed = true;
        for (const [eventSeq, session] of [
          [1, ready],
          [2, unavailable],
          [3, unavailable],
        ] as const) {
          yield {
            sessionId: 'session',
            eventSeq,
            kind: 'session',
            changes: { projection: projection(session) },
          } as unknown as SessionChange;
        }
      }

      await new Promise<void>((resolve) =>
        signal.addEventListener('abort', () => resolve(), { once: true }),
      );
    };

    const feed = createSessionFeed(api, 'session', 'actor', storage);
    feed.connect();
    try {
      await vi.waitFor(() => expect(snapshotRead).toHaveBeenCalledTimes(2));
      await vi.waitFor(() => expect(feed.getSnapshot().snapshot?.session.readiness).toBe('ready'));
      // One recheck for the change to unavailable, none for the repeat or the reloaded snapshot.
      expect(providers).toHaveBeenCalledOnce();
    } finally {
      feed.disconnect();
    }
  });
  it('does not reconnect after a pending login recheck outlives its view', async () => {
    const { storage, api } = setup();
    const snapshotRead = vi.fn<ManagedSessionsApi['snapshot']>().mockResolvedValue(snapshot);
    api.snapshot = snapshotRead;
    const check = Promise.withResolvers<{ items: [] }>();
    api.providers = () => check.promise;
    const feed = createSessionFeed(api, 'session', 'actor', storage);
    const checking = feed.recheckProvider();
    feed.disconnect();
    check.resolve({ items: [] });
    await checking;
    expect(snapshotRead).not.toHaveBeenCalled();
    expect(feed.getSnapshot().commandBusy).toBe(false);
  });
  it.each(['remove-throws', 'remove-ignored'] as const)(
    'retains an acknowledged command until durable cleanup succeeds: %s',
    async (failure) => {
      const { storage, api } = setup();
      const start = vi.fn<ManagedSessionsApi['start']>().mockResolvedValue({ turnId: 'turn' });
      api.start = start;
      let cleanupAvailable = false;
      const intermittent = {
        ...storage,
        removeItem(key: string) {
          if (key.endsWith(':pending') && !cleanupAvailable) {
            if (failure === 'remove-throws') {
              throw new Error('Storage cleanup denied');
            }

            return;
          }

          storage.removeItem(key);
        },
      };
      const first = createSessionFeed(api, 'session', 'actor', intermittent);
      first.setDraft('First command');
      await first.send();
      const original = start.mock.calls[0]![1];
      expect(first.getSnapshot()).toMatchObject({
        pending: original,
        commandBusy: false,
        commandError: true,
      });
      const remounted = createSessionFeed(api, 'session', 'actor', intermittent);
      expect(remounted.getSnapshot().pending).toEqual(original);
      remounted.setDraft('Next command');
      await remounted.send();
      expect(start.mock.calls[1]![1]).toEqual(original);
      expect(remounted.getSnapshot().pending).toEqual(original);
      cleanupAvailable = true;
      await remounted.send();
      expect(start.mock.calls[2]![1]).toEqual(original);
      expect(remounted.getSnapshot().pending).toBeUndefined();
      expect(remounted.getSnapshot().draft).toBe('Next command');
      const recovered = createSessionFeed(api, 'session', 'actor', intermittent);
      expect(recovered.getSnapshot().pending).toBeUndefined();
      await recovered.send();
      expect(start.mock.calls[3]![1]).toMatchObject({ message: 'Next command' });
      expect(start.mock.calls[3]![1].requestId).not.toBe(original.requestId);
      expect(recovered.getSnapshot().pending).toBeUndefined();
    },
  );
  it.each(['missing', 'write-throws', 'write-ignored', 'readback-throws'] as const)(
    'does not dispatch without confirmed request retention: %s',
    async (failure) => {
      const { storage, api, start } = setup();
      let written = false;
      const blocked =
        failure === 'missing'
          ? undefined
          : {
              ...storage,
              setItem(key: string, value: string) {
                if (!key.endsWith(':pending')) {
                  return storage.setItem(key, value);
                }

                if (failure === 'write-throws') {
                  throw new Error('Storage denied');
                }

                written = true;
                if (failure !== 'write-ignored') {
                  storage.setItem(key, value);
                }
              },
              getItem(key: string) {
                if (written && key.endsWith(':pending') && failure === 'readback-throws') {
                  throw new Error('Storage read denied');
                }

                return storage.getItem(key);
              },
            };
      const feed = createSessionFeed(api, 'session', 'actor', blocked);
      feed.setDraft('Change workspace once');
      await feed.send();
      expect(start).not.toHaveBeenCalled();
      expect(feed.getSnapshot()).toMatchObject({
        draft: 'Change workspace once',
        commandBusy: false,
        commandError: true,
      });
    },
  );
  it('blocks an unreadable remount after a lost ACK and resumes the same terminal command when storage returns', async () => {
    const { storage, api } = setup();
    const executed = new Set<string>();
    let unavailable = false;
    const start = vi.fn<ManagedSessionsApi['start']>((_id, request) => {
      const duplicate = executed.has(request.requestId);
      executed.add(request.requestId);

      return duplicate
        ? Promise.resolve({ turnId: 'completed-turn' })
        : Promise.reject(new Error('Terminal outcome committed, ACK lost'));
    });
    api.start = start;
    const intermittent = {
      ...storage,
      getItem(key: string) {
        if (unavailable) {
          throw new Error('Storage denied');
        }

        return storage.getItem(key);
      },
    };
    const first = createSessionFeed(api, 'session', 'actor', intermittent);
    first.setDraft('Change workspace once');
    await first.send();
    unavailable = true;
    const unreadable = createSessionFeed(api, 'session', 'actor', intermittent);
    unreadable.setDraft('Change workspace once');
    await unreadable.send();
    expect(start).toHaveBeenCalledTimes(1);
    unavailable = false;
    const recovered = createSessionFeed(api, 'session', 'actor', intermittent);
    await recovered.send();
    expect(start.mock.calls[1]).toEqual(start.mock.calls[0]);
    expect(executed.size).toBe(1);
    expect(recovered.getSnapshot().pending).toBeUndefined();
    expect(
      createSessionFeed(api, 'session', 'actor', intermittent).getSnapshot().pending,
    ).toBeUndefined();
  });
  it('invalidates Work reads when a Turn settles or its interaction completes', async () => {
    const { storage, api } = setup();
    api.watch = async function* (_id, _after, signal) {
      const projection = {
        session: snapshot.session,
        activeTurn: null,
        currentActivity: null,
        interaction: null,
      };
      yield {
        sessionId: 'session',
        eventSeq: 1,
        kind: 'turn',
        changes: {
          turn: {
            turnId: 'turn',
            state: 'terminal',
            outcome: 'cancelled',
            revision: 2,
            createdAt: 'now',
            updatedAt: 'now',
            completedAt: 'now',
            userMessage: { text: 'request', complete: true },
          },
          projection,
        },
      } satisfies SessionChange;
      yield {
        sessionId: 'session',
        eventSeq: 2,
        kind: 'interaction',
        changes: {
          projection: {
            ...projection,
            activeTurn: { turnId: 'another', state: 'active', revision: 2, startedAt: 'now' },
          },
        },
      } satisfies SessionChange;
      await new Promise<void>((resolve) =>
        signal.addEventListener('abort', () => resolve(), { once: true }),
      );
    };

    const feed = createSessionFeed(api, 'session', 'actor', storage);
    const refresh = vi.fn();
    feed.subscribeWork(refresh);
    feed.connect();
    try {
      await vi.waitFor(() => expect(refresh.mock.calls).toEqual([['turn'], ['another']]));
    } finally {
      feed.disconnect();
    }
  });
  it('asks open Work views to read again the Turns of each snapshot load', async () => {
    const { storage, api } = setup();
    api.snapshot = vi.fn<ManagedSessionsApi['snapshot']>().mockResolvedValue({
      ...snapshot,
      entries: [{ id: 'entry', ordinal: 0, turnId: 'ended' }],
      activeTurn: { turnId: 'active' },
    } as unknown as SessionSnapshot);
    const feed = createSessionFeed(api, 'session', 'actor', storage);
    const refresh = vi.fn();
    feed.subscribeWork(refresh);
    feed.connect();
    try {
      await vi.waitFor(() => expect(refresh.mock.calls).toEqual([['active'], ['ended']]));
    } finally {
      feed.disconnect();
    }
  });
  it('tells listeners about a burst of streamed changes at most twice, each applied at once', async () => {
    const { storage, api } = setup();
    const applied: number[] = [];
    api.watch = async function* (_id, _after, signal) {
      for (const eventSeq of [1, 2, 3]) {
        yield {
          sessionId: 'session',
          eventSeq,
          kind: 'telemetry',
          changes: { telemetryRevision: eventSeq },
        } satisfies SessionChange;
        applied.push(feed.getSnapshot().snapshot!.eventSeq);
      }

      await new Promise<void>((resolve) =>
        signal.addEventListener('abort', () => resolve(), { once: true }),
      );
    };

    const feed = createSessionFeed(api, 'session', 'actor', storage);
    const seen: (number | undefined)[] = [];
    feed.subscribe(() => seen.push(feed.getSnapshot().snapshot?.eventSeq));
    feed.connect();
    try {
      await vi.waitFor(() => expect(seen.at(-1)).toBe(3));
      expect(applied).toEqual([1, 2, 3]);
      // The snapshot load, the burst's first change, then the rest of it together.
      expect(seen.filter((seq) => seq !== undefined)).toEqual([0, 1, 3]);
    } finally {
      feed.disconnect();
    }
  });
  it('signals telemetry: resync after each snapshot load, then each telemetry revision', async () => {
    const { storage, api } = setup();
    api.watch = async function* (_id, _after, signal) {
      yield {
        sessionId: 'session',
        eventSeq: 1,
        kind: 'telemetry',
        changes: { telemetryRevision: 7 },
      } satisfies SessionChange;
      await new Promise<void>((resolve) =>
        signal.addEventListener('abort', () => resolve(), { once: true }),
      );
    };

    const feed = createSessionFeed(api, 'session', 'actor', storage);
    const telemetry = vi.fn();
    feed.subscribeTelemetry(telemetry);
    feed.connect();
    try {
      await vi.waitFor(() =>
        expect(telemetry.mock.calls).toEqual([
          [{ kind: 'resync' }],
          [{ kind: 'revision', revision: 7 }],
        ]),
      );
      expect(feed.getSnapshot().snapshot?.eventSeq).toBe(1);
    } finally {
      feed.disconnect();
    }
  });
  it('signals artifacts after each snapshot load and on every change of them', async () => {
    const { storage, api } = setup();
    let publish: () => void = () => undefined;
    const published = new Promise<void>((resolve) => {
      publish = resolve;
    });
    api.watch = async function* (_id, _after, signal) {
      await published;
      yield {
        sessionId: 'session',
        eventSeq: 1,
        kind: 'artifacts',
        changes: { artifactId: '00000000-0000-4000-8000-000000000001' },
      } satisfies SessionChange;
      await new Promise<void>((resolve) =>
        signal.addEventListener('abort', () => resolve(), { once: true }),
      );
    };

    const feed = createSessionFeed(api, 'session', 'actor', storage);
    const artifacts = vi.fn();
    feed.subscribeArtifacts(artifacts);
    feed.connect();
    try {
      await vi.waitFor(() => expect(artifacts).toHaveBeenCalledTimes(1));
      publish();
      await vi.waitFor(() => expect(artifacts).toHaveBeenCalledTimes(2));
    } finally {
      feed.disconnect();
    }
  });
  it('does not clear a newer owner draft or command when an unmounted request settles', async () => {
    const { storage, api } = setup();
    let accept: () => void = () => {
      throw new Error('Not started');
    };

    api.start = vi.fn(
      () =>
        new Promise<{ turnId: string }>((resolve) => {
          accept = () => resolve({ turnId: 'turn' });
        }),
    );
    const first = createSessionFeed(api, 'session', 'actor', storage);
    first.setDraft('Old command');
    const request = first.send();
    first.disconnect();
    const second = createSessionFeed(api, 'session', 'actor', storage);
    second.setDraft('New unsent draft');
    accept();
    await request;
    expect(createSessionFeed(api, 'session', 'actor', storage).getSnapshot().draft).toBe(
      'New unsent draft',
    );
  });
  it('retains the exact command across a failed request and route remount', async () => {
    const { storage, api, start } = setup();
    const first = createSessionFeed(api, 'session', 'actor', storage);
    first.setDraft('Unsent text');
    await first.send();
    expect(first.getSnapshot().pending).toBeDefined();
    const second = createSessionFeed(api, 'session', 'actor', storage);
    await second.send();
    expect(start.mock.calls[0]).toEqual(start.mock.calls[1]);
    expect(second.getSnapshot().draft).toBe('');
    expect(second.getSnapshot().pending).toBeUndefined();
  });
  it('sends another message beside the draft, which stays through success, refusal and a lost answer', async () => {
    const { storage, api } = setup();
    const refusal = new ApiError({
      kind: 'conflict',
      operation: 'sessions.start',
      outcome: 'not-applied',
      retryable: false,
      status: 409,
      code: 'TURN_CONFLICT',
    });
    const start = vi
      .fn<ManagedSessionsApi['start']>()
      .mockResolvedValueOnce({ turnId: 'turn' })
      .mockRejectedValueOnce(refusal)
      .mockRejectedValue(new Error('Lost acknowledgement'));
    api.start = start;
    const feed = createSessionFeed(api, 'session', 'actor', storage);
    const mode = { mode: 'workspace-write', providerModeId: 'acceptEdits' } as const;

    expect(await feed.send(mode, 'With no draft')).toBe('sent');
    expect(start.mock.calls[0]![1]).toMatchObject({ message: 'With no draft', ...mode });
    feed.setDraft('Half a thought');
    expect(await feed.send(undefined, 'Refused')).toBe('refused');
    expect(feed.getSnapshot()).toMatchObject({
      draft: 'Half a thought',
      sendFailure: 'TURN_CONFLICT',
    });
    expect(await feed.send(undefined, 'Lost')).toBe('unconfirmed');
    expect(feed.getSnapshot()).toMatchObject({
      draft: 'Half a thought',
      pending: { message: 'Lost' },
    });
    // The retained request goes first; another message does not replace or repeat it.
    expect(await feed.send(undefined, 'Another')).toBe('refused');
    expect(start).toHaveBeenCalledTimes(3);
    await feed.checkUnconfirmed();
    expect(feed.getSnapshot().draft).toBe('Half a thought');
    expect(feed.getSnapshot().pending).toBeUndefined();

    feed.setDraft('');
    await feed.send(undefined, 'Lost again');
    await feed.checkUnconfirmed();
    expect(feed.getSnapshot().draft).toBe('');
  });
  it.each([
    ['a retry', (feed: SessionFeed) => feed.send()],
    ['a check of the Session', (feed: SessionFeed) => feed.checkUnconfirmed()],
  ])('knows an answer to an artifact as sent after %s confirmed it', async (_how, confirm) => {
    const { storage, api, start } = setup();
    const feed = createSessionFeed(api, 'session', 'actor', storage);
    const shown = {
      artifactId: '1b4e28ba-2fa1-4d2e-883f-0016d3cca427',
      version: 2,
      title: 'Moving a visit',
    };
    expect(await feed.send(undefined, answerMessage('Answer to', shown, 'Twice.'))).toBe(
      'unconfirmed',
    );
    expect(feed.getSnapshot().answers).toEqual({});
    api.snapshot = vi.fn().mockResolvedValue({
      ...snapshot,
      activeTurn: { turnId: 'turn' },
    });
    await confirm(feed);
    expect(start).toHaveBeenCalledTimes(2);
    expect(feed.getSnapshot().answers).toEqual({
      [artifactAddress(shown.artifactId, 2)]: { text: 'Twice.', at: expect.any(String) as string },
    });
  });
  it('partitions private browser drafts by authenticated identity', () => {
    const { storage, api } = setup();
    createSessionFeed(api, 'session', 'alice', storage).setDraft('Private');
    expect(createSessionFeed(api, 'session', 'bob', storage).getSnapshot().draft).toBe('');
  });
  it('does not clear a changed draft after the old command settles', async () => {
    const { storage, api } = setup();
    let accepted: () => void = () => {
      throw new Error('Command has not started');
    };

    api.start = vi.fn(
      () =>
        new Promise<{ turnId: string }>((resolve) => {
          accepted = () => resolve({ turnId: 'turn' });
        }),
    );
    const feed = createSessionFeed(api, 'session', 'actor', storage);
    feed.setDraft('First');
    const sent = feed.send();
    feed.setDraft('New text');
    accepted();
    await sent;
    expect(feed.getSnapshot().draft).toBe('New text');
    expect(createSessionFeed(api, 'session', 'actor', storage).getSnapshot().draft).toBe(
      'New text',
    );
  });
  it.each([
    ['refused', 'conflict', 409, undefined],
    ['without an answer', 'timeout', undefined, 'First'],
  ] as const)(
    'puts a message %s back in front of what was typed meanwhile',
    async (_name, kind, status, pending) => {
      const { storage, api } = setup();
      let settle: () => void = () => undefined;
      const start = vi.fn<ManagedSessionsApi['start']>().mockImplementationOnce(
        () =>
          new Promise((_resolve, reject) => {
            settle = () =>
              reject(
                new ApiError({
                  kind,
                  operation: 'sessions.start',
                  outcome: status ? 'not-applied' : 'unknown',
                  retryable: !status,
                  ...(status ? { status, code: 'TURN_CONFLICT' } : {}),
                }),
              );
          }),
      );
      start.mockResolvedValue({ turnId: 'turn' });
      api.start = start;
      const feed = createSessionFeed(api, 'session', 'actor', storage);
      const opened = () => createSessionFeed(api, 'session', 'actor', storage).getSnapshot();
      feed.setDraft('First');
      const sent = feed.send();
      expect(feed.getSnapshot()).toMatchObject({ draft: '', sending: true });
      expect(shown(feed.getSnapshot())).toEqual(['First']);
      expect(opened()).toMatchObject({ draft: 'First', outgoing: [] });
      feed.setDraft('Next');
      expect(opened().draft).toBe('First\n\nNext');
      settle();
      await sent;
      expect(feed.getSnapshot()).toMatchObject({
        draft: 'First\n\nNext',
        sending: false,
        outgoing: [],
      });
      expect(opened().draft).toBe('First\n\nNext');
      expect(feed.getSnapshot().pending?.message).toBe(pending);

      await feed.send();
      // A kept request goes again as it was, and leaves the rest to be sent.
      expect(start.mock.calls[1]![1].message).toBe(pending ?? 'First\n\nNext');
      expect(feed.getSnapshot().draft).toBe(pending ? 'Next' : '');
      expect(opened().draft).toBe(pending ? 'Next' : '');
    },
  );
  it('threads the selected next-Turn model/effort override into StartTurn', async () => {
    const { storage, api } = setup();
    const start = vi.fn<ManagedSessionsApi['start']>().mockResolvedValue({ turnId: 'turn' });
    api.start = start;
    const feed = createSessionFeed(api, 'session', 'actor', storage);
    feed.setDraft('Explicit next-Turn request');
    feed.setModel('model-a', 'high');
    await feed.send();
    expect(start.mock.calls[0]![1]).toMatchObject({ modelId: 'model-a', effort: 'high' });
  });
  it('omits model/effort overrides from StartTurn when the picker was never touched', async () => {
    const { storage, api } = setup();
    const start = vi.fn<ManagedSessionsApi['start']>().mockResolvedValue({ turnId: 'turn' });
    api.start = start;
    const feed = createSessionFeed(api, 'session', 'actor', storage);
    feed.setDraft('Inherit the pinned Session model');
    await feed.send();
    expect(start.mock.calls[0]![1]).not.toHaveProperty('modelId');
    expect(start.mock.calls[0]![1]).not.toHaveProperty('effort');
  });
  it('clears a previously selected model/effort override once deselected', () => {
    const { storage, api } = setup();
    const feed = createSessionFeed(api, 'session', 'actor', storage);
    feed.setModel('model-a', 'high');
    expect(feed.getSnapshot()).toMatchObject({ modelOverride: 'model-a', effortOverride: 'high' });
    feed.setModel(undefined, undefined);
    expect(feed.getSnapshot().modelOverride).toBeUndefined();
    expect(feed.getSnapshot().effortOverride).toBeUndefined();
  });
  it('persists a selected mode in the Session for subsequent Turns', async () => {
    const { storage, api } = setup();
    const selectMode = vi.spyOn(api, 'selectMode');
    const start = vi.fn<ManagedSessionsApi['start']>().mockResolvedValue({ turnId: 'turn' });
    api.start = start;
    const feed = createSessionFeed(api, 'session', 'actor', storage);
    feed.connect();
    await vi.waitFor(() => expect(feed.getSnapshot().snapshot).toBeDefined());
    feed.setDraft('Plan it first');
    await feed.setWorkMode({ mode: 'read-only', providerModeId: 'plan' });
    await feed.send();
    expect(selectMode).toHaveBeenCalledOnce();
    expect(selectMode.mock.calls[0]?.[0]).toBe('session');
    expect(selectMode.mock.calls[0]?.[1]).toMatchObject({
      mode: 'read-only',
      providerModeId: 'plan',
    });
    expect(start.mock.calls[0]![1]).not.toHaveProperty('mode');
    expect(start.mock.calls[0]![1]).not.toHaveProperty('providerModeId');
    expect(feed.getSnapshot().snapshot?.session).toMatchObject({
      mode: 'read-only',
      providerModeId: 'plan',
    });
  });
  it('sends an open attempt message with the selected mode captured for its queued Turn', async () => {
    const { storage, api } = setup();
    const openAttempt = {
      ...snapshot,
      session: {
        sessionId: 'session',
        mode: 'workspace-write' as const,
        providerModeId: 'acceptEdits',
        agentAttempt: {
          attemptId: 'attempt',
          open: true,
          input: 'after-step' as const,
          messages: [],
        },
      },
    } as unknown as SessionSnapshot;
    api.snapshot = vi.fn().mockResolvedValue(openAttempt);
    const start = vi.fn<ManagedSessionsApi['start']>().mockResolvedValue({ turnId: 'turn' });
    api.start = start;
    const feed = createSessionFeed(api, 'session', 'actor', storage);
    feed.connect();
    await vi.waitFor(() => expect(feed.getSnapshot().snapshot).toBeDefined());
    feed.setDraft('Continue with this mode');

    await feed.send();

    expect(start.mock.calls[0]?.[1]).toMatchObject({
      agentAttempt: { attemptId: 'attempt' },
      mode: 'workspace-write',
      providerModeId: 'acceptEdits',
    });
  });
  it('reads who may answer a change of the Task with the attempt', async () => {
    const { storage, api } = setup();
    const session = {
      sessionId: 'session',
      capabilities: { manage: true },
      agentAttempt: { attemptId: 'attempt', open: true, input: 'live', messages: [] },
    };
    const asked = {
      ...session,
      capabilities: { manage: true, taskChange: true },
      agentAttempt: { ...session.agentAttempt, taskChanges: [{ proposalId: 'p', state: 'open' }] },
    };
    api.snapshot = vi
      .fn()
      .mockResolvedValueOnce({ ...snapshot, session })
      .mockResolvedValue({ ...snapshot, session: asked });
    const feed = createSessionFeed(api, 'session', 'actor', storage);
    feed.connect();
    await vi.waitFor(() => expect(feed.getSnapshot().snapshot).toBeDefined());

    await feed.refreshAttempts();

    expect(feed.getSnapshot().snapshot?.session).toMatchObject(asked);
    feed.disconnect();
  });
  it('does not persist a mode twice when the selected Session mode is already current', async () => {
    const { storage, api } = setup();
    const selectMode = vi.spyOn(api, 'selectMode');
    const feed = createSessionFeed(api, 'session', 'actor', storage);
    feed.connect();
    await vi.waitFor(() => expect(feed.getSnapshot().snapshot).toBeDefined());
    await feed.setWorkMode({ mode: 'workspace-write', providerModeId: 'acceptEdits' });
    await feed.setWorkMode({ mode: 'workspace-write', providerModeId: 'acceptEdits' });
    expect(selectMode).toHaveBeenCalledOnce();
  });
  it('releases a definitely refused command: the Composer unlocks and the edited draft is a new request', async () => {
    const { storage, api } = setup();
    const refusal = new ApiError({
      kind: 'precondition',
      operation: 'sessions',
      outcome: 'not-applied',
      retryable: false,
      status: 422,
      code: 'CAPABILITY_UNSUPPORTED',
    });
    const start = vi
      .fn<ManagedSessionsApi['start']>()
      .mockRejectedValueOnce(refusal)
      .mockResolvedValue({ turnId: 'turn' });
    api.start = start;
    const feed = createSessionFeed(api, 'session', 'actor', storage);
    feed.setDraft('Try an unsupported override');
    feed.setModel('model-a', 'ultra');
    await feed.send();
    expect(feed.getSnapshot()).toMatchObject({
      commandBusy: false,
      commandError: true,
      draft: 'Try an unsupported override',
      modelOverride: 'model-a',
    });
    expect(feed.getSnapshot().pending).toBeUndefined();
    expect(
      createSessionFeed(api, 'session', 'actor', storage).getSnapshot().pending,
    ).toBeUndefined();
    feed.setModel(undefined, undefined);
    feed.setDraft('Edited without the override');
    await feed.send();
    const [first, second] = [start.mock.calls[0]![1], start.mock.calls[1]![1]];
    expect(second).toMatchObject({ message: 'Edited without the override' });
    expect(second).not.toHaveProperty('modelId');
    expect(second.requestId).not.toBe(first.requestId);
    expect(feed.getSnapshot().commandError).toBe(false);
  });
  it('releases a start the Runtime refused with SESSION_RECOVERY_REQUIRED: its admission committed nothing', async () => {
    const { storage, api } = setup();
    const post = vi.fn().mockRejectedValue(
      new HttpClientError('conflict', {
        kind: 'http',
        status: 409,
        data: { error: 'session_error', code: 'SESSION_RECOVERY_REQUIRED', message: 'recover' },
      }),
    );
    const transport = createManagedSessionsApi({ post } as unknown as HttpRequestClient);
    const feed = createSessionFeed(
      { ...api, start: (id, input) => transport.start(id, input) },
      'session',
      'actor',
      storage,
    );
    feed.setDraft('Refused');
    await feed.send();
    expect(feed.getSnapshot()).toMatchObject({
      commandError: true,
      sendFailure: 'SESSION_RECOVERY_REQUIRED',
      draft: 'Refused',
    });
    expect(feed.getSnapshot().pending).toBeUndefined();
    expect(
      createSessionFeed(api, 'session', 'actor', storage).getSnapshot().pending,
    ).toBeUndefined();
  });
  it.each([
    ['refused because the agent is unavailable', { reason: 'agent-unavailable' }, true],
    ['answered with a provider failure of another cause', undefined, false],
  ])('keeps the text of a message %s', async (_what, details, refused) => {
    const { storage, api } = setup();
    const post = vi.fn().mockRejectedValue(
      new HttpClientError('unavailable', {
        kind: 'http',
        status: 503,
        data: { error: 'session_error', code: 'PROVIDER_UNAVAILABLE', message: 'm', details },
      }),
    );
    const transport = createManagedSessionsApi({ post } as unknown as HttpRequestClient);
    const feed = createSessionFeed(
      { ...api, start: (id, input) => transport.start(id, input) },
      'session',
      'actor',
      storage,
    );
    feed.setDraft('Refused');
    await feed.send();
    expect(feed.getSnapshot()).toMatchObject({
      commandError: true,
      sendFailure: refused ? 'PROVIDER_UNAVAILABLE' : 'unconfirmed',
      draft: 'Refused',
    });
    expect(feed.getSnapshot().pending === undefined).toBe(refused);
  });
  it('keeps the command when the start acknowledgement has the wrong shape (outcome unknown)', async () => {
    const { storage, api } = setup();
    const post = vi.fn().mockResolvedValue({ accepted: true });
    const transport = createManagedSessionsApi({ post } as unknown as HttpRequestClient);
    const feed = createSessionFeed(
      { ...api, start: (id, input) => transport.start(id, input) },
      'session',
      'actor',
      storage,
    );
    feed.setDraft('Maybe started');
    await feed.send();
    const pending = feed.getSnapshot().pending;
    expect(pending).toMatchObject({ message: 'Maybe started' });
    expect(feed.getSnapshot()).toMatchObject({ commandError: true, draft: 'Maybe started' });
    expect(createSessionFeed(api, 'session', 'actor', storage).getSnapshot().pending).toEqual(
      pending,
    );
  });
  it('treats any other 409 as a definite refusal of the command', async () => {
    const { storage, api } = setup();
    const post = vi.fn().mockRejectedValue(
      new HttpClientError('conflict', {
        kind: 'http',
        status: 409,
        data: { error: 'session_error', code: 'TURN_CONFLICT', message: 'busy' },
      }),
    );
    const transport = createManagedSessionsApi({ post } as unknown as HttpRequestClient);
    const feed = createSessionFeed(
      { ...api, start: (id, input) => transport.start(id, input) },
      'session',
      'actor',
      storage,
    );
    feed.setDraft('Refused');
    await feed.send();
    expect(feed.getSnapshot().pending).toBeUndefined();
    expect(feed.getSnapshot().commandError).toBe(true);
  });
  it('offers an explicit discard for an unreadable retained command and never overwrites it', async () => {
    const { storage, api, start } = setup();
    storage.setItem('nevo:session:actor:session:pending', '{not json');
    const feed = createSessionFeed(api, 'session', 'actor', storage);
    expect(feed.getSnapshot().pendingUnreadable).toBe(true);
    feed.setDraft('New command');
    await feed.send();
    expect(start).not.toHaveBeenCalled();
    expect(storage.getItem('nevo:session:actor:session:pending')).toBe('{not json');
    expect(feed.discardPending()).toBe(true);
    expect(feed.getSnapshot()).toMatchObject({ pendingUnreadable: false, draft: 'New command' });
    await feed.send();
    expect(start).toHaveBeenCalledOnce();
  });
  it('keeps blocking, without a discard offer, while the retained command storage is unavailable', async () => {
    const { storage, api, start } = setup();
    const denied = {
      ...storage,
      getItem: () => {
        throw new Error('Storage denied');
      },
    };
    const feed = createSessionFeed(api, 'session', 'actor', denied);
    expect(feed.getSnapshot().pendingUnreadable).toBe(false);
    feed.setDraft('Blocked');
    await feed.send();
    expect(start).not.toHaveBeenCalled();
    expect(feed.discardPending()).toBe(false);
  });
  it('reuses one requestId for an identical interaction answer and a new one for a changed answer', async () => {
    const { storage, api } = setup();
    const respond = vi
      .fn<ManagedSessionsApi['respond']>()
      .mockRejectedValueOnce(new Error('Lost acknowledgement'))
      .mockResolvedValue({ turnId: 'turn', interactionId: 'interaction' });
    api.respond = respond;
    const feed = createSessionFeed(api, 'session', 'actor', storage);
    await feed.respond('interaction', { kind: 'permission', decision: 'allow' });
    await feed.respond('interaction', { kind: 'permission', decision: 'allow' });
    expect(respond.mock.calls[1]![2]).toEqual(respond.mock.calls[0]![2]);
    const lost = vi
      .fn<ManagedSessionsApi['respond']>()
      .mockRejectedValueOnce(new Error('Lost acknowledgement'))
      .mockResolvedValue({ turnId: 'turn', interactionId: 'interaction' });
    api.respond = lost;
    await feed.respond('interaction-2', { kind: 'permission', decision: 'allow' });
    await feed.respond('interaction-2', { kind: 'permission', decision: 'deny' });
    expect(lost.mock.calls[1]![2].requestId).not.toBe(lost.mock.calls[0]![2].requestId);
  });
  it('does not replay an interaction answer the Runtime definitely refused', async () => {
    const { storage, api } = setup();
    const expired = new ApiError({
      kind: 'conflict',
      operation: 'sessions',
      outcome: 'not-applied',
      retryable: false,
      status: 409,
      code: 'INTERACTION_EXPIRED',
    });
    const respond = vi
      .fn<ManagedSessionsApi['respond']>()
      .mockRejectedValueOnce(expired)
      .mockResolvedValue({ turnId: 'turn', interactionId: 'interaction' });
    api.respond = respond;
    const feed = createSessionFeed(api, 'session', 'actor', storage);
    await feed.respond('interaction', { kind: 'permission', decision: 'allow' });
    await feed.respond('interaction', { kind: 'permission', decision: 'allow' });
    expect(respond.mock.calls[1]![2].requestId).not.toBe(respond.mock.calls[0]![2].requestId);
  });
  it('disconnects the latest retry connection when its owner unmounts', async () => {
    const { storage, api } = setup();
    const signals: AbortSignal[] = [];
    api.watch = async function* (_id, _after, signal) {
      signals.push(signal);
      await new Promise<void>((resolve) =>
        signal.addEventListener('abort', () => resolve(), { once: true }),
      );
      yield undefined;
    };

    const feed = createSessionFeed(api, 'session', 'actor', storage);
    feed.connect();
    await vi.waitFor(() => expect(signals).toHaveLength(1));
    feed.connect();
    await vi.waitFor(() => expect(signals).toHaveLength(2));
    feed.disconnect();
    expect(signals.every((s) => s.aborted)).toBe(true);
  });
});

const unknownTurnId = '00000000-0000-4000-8000-0000000000aa';
const unknownTurnSnapshot = {
  ...snapshot,
  activeTurn: {
    turnId: unknownTurnId,
    state: 'unknown',
    revision: 1,
    startedAt: '2026-11-08T10:00:00Z',
  },
} as unknown as SessionSnapshot;
const sessionError = (status: number, code: string) =>
  new HttpClientError(code, {
    kind: 'http',
    status,
    data: { error: 'session_error', code, message: code },
  });

describe('Session feed reconcile of an unknown Turn', () => {
  function connected(answer: () => Promise<unknown>) {
    const { storage, api } = setup();
    api.snapshot = vi.fn().mockResolvedValue(unknownTurnSnapshot);
    const post = vi.fn((_url: string, _body: unknown) => answer());
    const transport = createManagedSessionsApi({ post } as unknown as HttpRequestClient);
    api.reconcile = (id, turnId, requestId) => transport.reconcile(id, turnId, requestId);
    const feed = createSessionFeed(api, 'session', 'actor', storage);
    feed.connect();

    return { feed, post };
  }

  it('reuses the request id after a lost answer and returns the settled result', async () => {
    const answers = [
      () => Promise.reject(new HttpClientError('offline', { kind: 'network' })),
      () => Promise.resolve({ turnId: unknownTurnId, outcome: 'failed', reconciled: true }),
    ];
    const { feed, post } = connected(() => answers.shift()!());
    await vi.waitFor(() => expect(feed.getSnapshot().snapshot).toBeDefined());
    await expect(feed.reconcile()).resolves.toBeUndefined();
    expect(feed.getSnapshot().reconcile).toEqual({
      turnId: unknownTurnId,
      status: 'unconfirmed',
    });
    await expect(feed.reconcile()).resolves.toEqual({
      turnId: unknownTurnId,
      outcome: 'failed',
      reconciled: true,
    });
    expect(post.mock.calls[0]![0]).toBe(`/api/sessions/session/turns/${unknownTurnId}/reconcile`);
    expect(post.mock.calls[1]![1]).toEqual(post.mock.calls[0]![1]);
    // Settled: the Turn's new state comes from the stream, nothing is patched locally.
    expect(feed.getSnapshot().reconcile).toEqual({ turnId: unknownTurnId, status: 'settled' });
    expect(feed.getSnapshot().snapshot?.activeTurn?.state).toBe('unknown');
    // Nothing to press until the stream moves the Turn out of `unknown`.
    await expect(feed.reconcile()).resolves.toBeUndefined();
    expect(post).toHaveBeenCalledTimes(2);
    feed.disconnect();
  });

  it('keeps the Turn unknown on 409 SESSION_RECOVERY_REQUIRED and sends a new request next time', async () => {
    const { feed, post } = connected(() =>
      Promise.reject(sessionError(409, 'SESSION_RECOVERY_REQUIRED')),
    );
    await vi.waitFor(() => expect(feed.getSnapshot().snapshot).toBeDefined());
    await feed.reconcile();
    expect(feed.getSnapshot().reconcile).toEqual({
      turnId: unknownTurnId,
      status: 'noEvidence',
    });
    expect(feed.getSnapshot().snapshot?.activeTurn?.state).toBe('unknown');
    await feed.reconcile();
    expect(post.mock.calls[1]![1]).not.toEqual(post.mock.calls[0]![1]);
    feed.disconnect();
  });

  it('reports any other definite answer as refused, with a new request next time', async () => {
    const { feed, post } = connected(() => Promise.reject(sessionError(403, 'forbidden')));
    await vi.waitFor(() => expect(feed.getSnapshot().snapshot).toBeDefined());
    await feed.reconcile();
    expect(feed.getSnapshot().reconcile).toEqual({
      turnId: unknownTurnId,
      status: 'refused',
      errorKind: 'forbidden',
    });
    await feed.reconcile();
    expect(post.mock.calls[1]![1]).not.toEqual(post.mock.calls[0]![1]);
    feed.disconnect();
  });

  it('ignores a second press while the check is pending', async () => {
    const answer = Promise.withResolvers<never>();
    const { feed, post } = connected(() => answer.promise);
    await vi.waitFor(() => expect(feed.getSnapshot().snapshot).toBeDefined());
    const first = feed.reconcile();
    expect(feed.getSnapshot().reconcile?.status).toBe('pending');
    await feed.reconcile();
    expect(post).toHaveBeenCalledOnce();
    answer.reject(new Error('lost'));
    await first;
    feed.disconnect();
  });

  it('sends nothing when the active Turn is not unknown', async () => {
    const { storage, api } = setup();
    const reconcile = vi.fn();
    api.reconcile = reconcile;
    const feed = createSessionFeed(api, 'session', 'actor', storage);
    feed.connect();
    await vi.waitFor(() => expect(feed.getSnapshot().snapshot).toBeDefined());
    await feed.reconcile();
    expect(reconcile).not.toHaveBeenCalled();
    feed.disconnect();
  });
});

describe('Session feed and a deleted or archived Session', () => {
  it('reports a Session read answered 404 SESSION_NOT_FOUND as not found', async () => {
    const { storage, api } = setup();
    const get = vi.fn().mockRejectedValue(sessionError(404, 'SESSION_NOT_FOUND'));
    const transport = createManagedSessionsApi({ get } as unknown as HttpRequestClient);
    api.snapshot = (id, signal) => transport.snapshot(id, signal);
    const feed = createSessionFeed(api, 'session', 'actor', storage);
    feed.connect();
    await vi.waitFor(() => expect(feed.getSnapshot().notFound).toBe(true));
  });

  it('reports a stream that reconnects into 404 SESSION_NOT_FOUND as not found', async () => {
    const { storage, api } = setup();
    // eslint-disable-next-line require-yield
    api.watch = async function* () {
      await Promise.resolve();

      throw sessionError(404, 'SESSION_NOT_FOUND');
    };

    const feed = createSessionFeed(api, 'session', 'actor', storage);
    feed.connect();
    await vi.waitFor(() => expect(feed.getSnapshot().notFound).toBe(true));
    expect(feed.getSnapshot().snapshot).toBeDefined();
  });

  it('treats any other stream failure as a lost connection, not a deleted Session', async () => {
    const { storage, api } = setup();
    // eslint-disable-next-line require-yield
    api.watch = async function* () {
      await Promise.resolve();

      throw sessionError(503, 'SESSION_STORE_UNAVAILABLE');
    };

    const feed = createSessionFeed(api, 'session', 'actor', storage);
    feed.connect();
    await vi.waitFor(() => expect(feed.getSnapshot().connection).toBe('error'));
    expect(feed.getSnapshot().notFound).toBe(false);
  });

  it('drops a retained start refused with 409 SESSION_ARCHIVED, keeps the draft and shows no retry', async () => {
    const { storage, api } = setup();
    const post = vi.fn().mockRejectedValue(sessionError(409, 'SESSION_ARCHIVED'));
    const transport = createManagedSessionsApi({ post } as unknown as HttpRequestClient);
    api.start = (id, input) => transport.start(id, input);
    const feed = createSessionFeed(api, 'session', 'actor', storage);
    feed.setDraft('Archived elsewhere');
    await feed.send();
    expect(feed.getSnapshot()).toMatchObject({
      commandError: false,
      archivedRefusal: true,
      draft: 'Archived elsewhere',
    });
    expect(feed.getSnapshot().pending).toBeUndefined();
    expect(storage.getItem('nevo:session:actor:session:pending')).toBeNull();
  });

  it('drops an interaction answer refused with 409 SESSION_ARCHIVED without the retry copy', async () => {
    const { storage, api } = setup();
    const post = vi
      .fn<(url: string, body: { requestId: string }) => Promise<never>>()
      .mockRejectedValue(sessionError(409, 'SESSION_ARCHIVED'));
    const transport = createManagedSessionsApi({ post } as unknown as HttpRequestClient);
    api.respond = (id, interactionId, input) => transport.respond(id, interactionId, input);
    const feed = createSessionFeed(api, 'session', 'actor', storage);
    await feed.respond('interaction', { kind: 'permission', decision: 'allow' });
    await feed.respond('interaction', { kind: 'permission', decision: 'allow' });
    expect(feed.getSnapshot()).toMatchObject({ commandError: false, archivedRefusal: true });
    expect(post.mock.calls[1]![1].requestId).not.toBe(post.mock.calls[0]![1].requestId);
  });

  it('clears the archived refusal when the Session projection arrives', async () => {
    const { storage, api } = setup();
    api.start = vi.fn().mockRejectedValue(
      new ApiError({
        kind: 'conflict',
        operation: 'sessions',
        outcome: 'not-applied',
        retryable: false,
        status: 409,
        code: 'SESSION_ARCHIVED',
      }),
    );
    const archived = {
      kind: 'session',
      sessionId: 'session',
      eventSeq: 1,
      changes: {
        projection: {
          session: { ...snapshot.session, archivedAt: '2026-11-08T10:00:00Z' },
          activeTurn: null,
          currentActivity: null,
          interaction: null,
        },
      },
    } as unknown as SessionChange;
    const event = Promise.withResolvers<void>();
    api.watch = async function* (_id, _after, signal) {
      await event.promise;
      yield archived;
      await new Promise<void>((resolve) =>
        signal.addEventListener('abort', () => resolve(), { once: true }),
      );
    };

    const feed = createSessionFeed(api, 'session', 'actor', storage);
    feed.connect();
    await vi.waitFor(() => expect(feed.getSnapshot().snapshot).toBeDefined());
    feed.setDraft('Too late');
    await feed.send();
    expect(feed.getSnapshot().archivedRefusal).toBe(true);
    event.resolve();
    await vi.waitFor(() => expect(feed.getSnapshot().archivedRefusal).toBe(false));
    expect(feed.getSnapshot().snapshot?.session.archivedAt).toBe('2026-11-08T10:00:00Z');
    feed.disconnect();
  });

  it.each([true, false])(
    'keeps a reopened session draft after a late response (success=%s)',
    async (success) => {
      const { storage, api } = setup();
      api.snapshot = vi
        .fn()
        .mockResolvedValueOnce({ ...snapshot, interaction: { interactionId: 'a' } })
        .mockResolvedValueOnce({ ...snapshot, interaction: { interactionId: 'b' } });
      let settle!: () => void;
      api.respond = () =>
        new Promise((resolve, reject) => {
          settle = () =>
            success
              ? resolve({ turnId: 'turn', interactionId: 'a' })
              : reject(new Error('offline'));
        });
      const first = createSessionFeed(api, 'session', 'actor', storage);
      first.connect();
      await vi.waitFor(() =>
        expect(first.getSnapshot().snapshot?.interaction?.interactionId).toBe('a'),
      );
      const pending = first.respond('a', {
        kind: 'question',
        answer: { optionIds: [], text: 'old' },
      });
      first.disconnect();
      const second = createSessionFeed(api, 'session', 'actor', storage);
      second.connect();
      await vi.waitFor(() =>
        expect(second.getSnapshot().snapshot?.interaction?.interactionId).toBe('b'),
      );
      const draft = { optionIds: [], text: 'new' };
      second.setInteractionDraft('b', draft);
      settle();
      await pending;
      expect(second.interactionDraft('b')).toEqual(draft);
      second.disconnect();
    },
  );
  it('restores a grouped draft even with an empty first answer', () => {
    const { storage, api } = setup();
    const draft = {
      optionIds: [],
      text: '',
      activeIndex: 2,
      additionalAnswers: [
        { optionIds: ['a', 'b'], text: 'details' },
        { optionIds: [], text: '' },
      ],
    };
    createSessionFeed(api, 'session', 'actor', storage).setInteractionDraft('group', draft);
    const reopened = createSessionFeed(api, 'session', 'actor', storage);
    expect(reopened.interactionDraft('group')).toEqual(draft);
    expect(reopened.interactionDraft('another')).toEqual({ optionIds: [], text: '' });
  });
  it('persists interaction drafts per owner, session and interactionId, keeps on error, and clears on success, expiry or logout', async () => {
    const { storage, api } = setup();
    const feed = createSessionFeed(api, 'session', 'actor', storage);
    feed.setInteractionDraft('q-1', { optionIds: ['a'], text: 'My comment' });

    // Reopening the session as the same actor restores the draft; another actor or question sees empty.
    const reopened = createSessionFeed(api, 'session', 'actor', storage);
    expect(reopened.interactionDraft('q-1')).toEqual({ optionIds: ['a'], text: 'My comment' });
    expect(reopened.interactionDraft('q-2')).toEqual({ optionIds: [], text: '' });
    const otherUser = createSessionFeed(api, 'session', 'other-actor', storage);
    expect(otherUser.interactionDraft('q-1')).toEqual({ optionIds: [], text: '' });

    // Failed respond keeps the draft so the user can retry.
    api.respond = vi
      .fn<ManagedSessionsApi['respond']>()
      .mockRejectedValueOnce(new Error('Network down'))
      .mockResolvedValueOnce({ turnId: 'turn', interactionId: 'q-1' });
    await reopened.respond('q-1', {
      kind: 'question',
      answer: { optionIds: ['a'], text: 'My comment' },
    });
    expect(reopened.getSnapshot().respondError).toBe(true);
    expect(reopened.getSnapshot().commandError).toBe(false);
    expect(reopened.interactionDraft('q-1')).toEqual({ optionIds: ['a'], text: 'My comment' });

    // Confirmed respond clears the draft and respondError.
    await reopened.respond('q-1', {
      kind: 'question',
      answer: { optionIds: ['a'], text: 'My comment' },
    });
    expect(reopened.getSnapshot().respondError).toBe(false);
    expect(reopened.interactionDraft('q-1')).toEqual({ optionIds: [], text: '' });

    // A general command error (e.g. recheckProvider failure) does not set respondError.
    api.providers = vi
      .fn<ManagedSessionsApi['providers']>()
      .mockRejectedValueOnce(new Error('Providers failed'));
    reopened.connect();
    await vi.waitFor(() => expect(reopened.getSnapshot().snapshot).toBeDefined());
    await reopened.recheckProvider();
    expect(reopened.getSnapshot().commandError).toBe(true);
    expect(reopened.getSnapshot().respondError).toBeFalsy();

    // A respondError for a previous question clears when the snapshot moves past that interaction.
    api.respond = vi
      .fn<ManagedSessionsApi['respond']>()
      .mockRejectedValueOnce(new Error('Network down'));
    const nextFeed = createSessionFeed(api, 'session', 'actor', storage);
    await nextFeed.respond('q-old', {
      kind: 'question',
      answer: { optionIds: ['a'] },
    });
    expect(nextFeed.getSnapshot().respondError).toBe(true);
    nextFeed.connect();
    await vi.waitFor(() => expect(nextFeed.getSnapshot().snapshot).toBeDefined());
    expect(nextFeed.getSnapshot().respondError).toBe(false);
    nextFeed.disconnect();

    // Expired or replaced interaction clears stale draft on snapshot update; logout clears all drafts.
    reopened.setInteractionDraft('q-stale', { optionIds: ['b'], text: 'Stale' });
    reopened.connect();
    await vi.waitFor(() => expect(reopened.getSnapshot().snapshot).toBeDefined());
    expect(reopened.interactionDraft('q-stale')).toEqual({ optionIds: [], text: '' });
    reopened.disconnect();
  });
  it('discards an unconfirmed retained request and restores its message to the draft', async () => {
    const { storage, api } = setup();
    api.start = vi
      .fn<ManagedSessionsApi['start']>()
      .mockRejectedValueOnce(new Error('Network lost'));
    const feed = createSessionFeed(api, 'session', 'actor', storage);
    feed.connect();
    await vi.waitFor(() => expect(feed.getSnapshot().snapshot).toBeDefined());

    feed.setDraft('Unsent instruction');
    await feed.send();
    expect(feed.getSnapshot().pending?.message).toBe('Unsent instruction');
    expect(feed.getSnapshot().sendFailure).toBe('unconfirmed');
    expect(storage.getItem('nevo:session:actor:session:pending')).not.toBeNull();

    expect(feed.discardPending()).toBe(true);
    expect(feed.getSnapshot().pending).toBeUndefined();
    expect(feed.getSnapshot().commandError).toBe(false);
    expect(feed.getSnapshot().draft).toBe('Unsent instruction');
    expect(storage.getItem('nevo:session:actor:session:pending')).toBeNull();
    expect(storage.getItem('nevo:session:actor:session:draft')).toBe('Unsent instruction');
    feed.disconnect();
  });
  it('marks a recovered pending request as unconfirmed on reload and warns that resending after discard uses a new requestId', async () => {
    const { storage, api } = setup();
    storage.setItem(
      'nevo:session:actor:session:pending',
      JSON.stringify({ requestId: 'req-1', message: 'Run once' }),
    );
    const start = vi.fn<ManagedSessionsApi['start']>().mockResolvedValue({ turnId: 'turn-2' });
    api.start = start;

    const reopened = createSessionFeed(api, 'session', 'actor', storage);
    expect(reopened.getSnapshot().pending).toEqual({ requestId: 'req-1', message: 'Run once' });
    expect(reopened.getSnapshot().commandError).toBe(true);
    expect(reopened.getSnapshot().sendFailure).toBe('unconfirmed');

    reopened.connect();
    await vi.waitFor(() => expect(reopened.getSnapshot().snapshot).toBeDefined());
    expect(reopened.discardPending()).toBe(true);
    await reopened.send();
    expect(start).toHaveBeenCalledOnce();
    expect(start.mock.calls[0]?.[1].requestId).not.toBe('req-1');
    reopened.disconnect();
  });
  it('recovers retention readiness on discardPending when storage was unavailable at init', async () => {
    const { storage, api } = setup();
    let readable = false;
    const flakyStorage = {
      getItem: (k: string) => {
        if (!readable) {
          throw new Error('Storage temporarily unavailable');
        }

        return storage.getItem(k);
      },
      setItem: (k: string, v: string) => storage.setItem(k, v),
      removeItem: (k: string) => storage.removeItem(k),
    };
    const start = vi.fn<ManagedSessionsApi['start']>().mockResolvedValue({ turnId: 'turn' });
    api.start = start;
    const feed = createSessionFeed(api, 'session', 'actor', flakyStorage);
    feed.connect();
    await vi.waitFor(() => expect(feed.getSnapshot().snapshot).toBeDefined());

    expect(feed.discardPending()).toBe(false);
    readable = true;
    expect(feed.discardPending()).toBe(true);
    feed.setDraft('After storage recovery');
    await feed.send();
    expect(start).toHaveBeenCalledOnce();
    feed.disconnect();
  });
  it('keeps pending and does not auto-send on checkUnconfirmed after reload even when an activeTurn exists or recheckProvider fails', async () => {
    const { storage, api } = setup();
    storage.setItem(
      'nevo:session:actor:session:pending',
      JSON.stringify({ requestId: 'req-1', message: 'Run once' }),
    );
    const start = vi.fn<ManagedSessionsApi['start']>().mockResolvedValue({ turnId: 'turn-1' });
    api.start = start;
    api.providers = vi
      .fn<ManagedSessionsApi['providers']>()
      .mockRejectedValueOnce(new Error('Provider check failed'));

    const reopened = createSessionFeed(api, 'session', 'actor', storage);
    reopened.connect();
    await vi.waitFor(() => expect(reopened.getSnapshot().snapshot).toBeDefined());

    await reopened.recheckProvider();
    expect(reopened.getSnapshot().commandError).toBe(true);
    expect(reopened.getSnapshot().sendFailure).toBeUndefined();
    expect(reopened.getSnapshot().pending).toEqual({ requestId: 'req-1', message: 'Run once' });

    api.snapshot = vi.fn().mockResolvedValue({
      ...snapshot,
      activeTurn: { turnId: 'unrelated-turn' },
    });
    await reopened.checkUnconfirmed();
    expect(start).not.toHaveBeenCalled();
    expect(reopened.getSnapshot().pending).toEqual({ requestId: 'req-1', message: 'Run once' });
    expect(reopened.getSnapshot().sendFailure).toBe('unconfirmed');
    reopened.disconnect();
  });
  it('keeps pending after reload when checkUnconfirmed sees a different newer message instead of falsely releasing it', async () => {
    const { storage, api } = setup();
    storage.setItem(
      'nevo:session:actor:session:pending',
      JSON.stringify({ requestId: 'req-1', message: 'First instruction' }),
    );
    api.snapshot = vi.fn().mockResolvedValue({
      ...snapshot,
      entries: [
        {
          id: 'e-2',
          ordinal: 2,
          kind: 'request',
          text: { text: 'Message from another browser', complete: true },
        },
      ],
    });

    const reopened = createSessionFeed(api, 'session', 'actor', storage);
    reopened.connect();
    await vi.waitFor(() => expect(reopened.getSnapshot().snapshot).toBeDefined());

    await reopened.checkUnconfirmed();
    expect(reopened.getSnapshot().pending).toEqual({
      requestId: 'req-1',
      message: 'First instruction',
    });
    expect(reopened.getSnapshot().commandError).toBe(true);
    expect(reopened.getSnapshot().sendFailure).toBe('unconfirmed');
    reopened.disconnect();
  });
});
