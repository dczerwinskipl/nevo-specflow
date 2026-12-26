import { describe, expect, it, vi } from 'vitest';
import type {
  ConversationEntry,
  SessionChange,
  SessionSnapshot,
  StartTurnResult,
} from '@nevo/specflow-contracts/sessions';
import { ApiError } from '../../../api';
import type { ManagedSessionsApi } from './api';
import { answerMessage } from './artifacts/answer/answerMessage';
import { createSessionFeed, type SessionFeed } from './feed';

const request = (
  ordinal: number,
  text: string,
  more: Partial<ConversationEntry> = {},
): ConversationEntry => ({
  id: `e${ordinal}`,
  ordinal,
  revision: 1,
  turnId: `t${ordinal}`,
  kind: 'request',
  text: { text, complete: true },
  createdAt: 'now',
  ...more,
});

const session = (
  entries: ConversationEntry[],
  eventSeq = 0,
  waiting?: { id: string; text: string }[],
  working = true,
) =>
  ({
    session: {
      sessionId: 'session',
      capabilities: {},
      ...(waiting
        ? {
            agentAttempt: {
              attemptId: 'attempt',
              open: true,
              input: 'live',
              messages: waiting.map(({ id, text }) => ({
                messageId: id,
                text,
                sentAt: 'now',
                state: 'queued',
              })),
            },
          }
        : {}),
    },
    eventSeq,
    revision: eventSeq,
    entries,
    history: { hasOlder: false },
    ...(waiting && working ? { activeTurn: { turnId: 'running' } } : {}),
  }) as unknown as SessionSnapshot;

/** The brief of a Turn that made the stopped agent continue, with the owner's note. */
const brief = (ordinal: number, ownerNote: string) =>
  request(ordinal, '# Brief', {
    origin: {
      kind: 'specflow-step-brief',
      specId: 'spec',
      step: { id: 'design', title: 'Design' },
      attempt: 1,
      continuation: true,
      ownerNote,
    },
  });

/** A connected feed whose Session reads, stream and answers the test gives one by one. */
async function connected(first: SessionSnapshot) {
  let served = first;
  let eventSeq = first.eventSeq;
  const data = new Map<string, string>();
  const queue: (SessionChange | undefined)[] = [];
  let wake: (() => void) | undefined;
  const answers: PromiseWithResolvers<StartTurnResult>[] = [];
  const api = {
    snapshot: vi.fn(() => Promise.resolve(served)),
    start: vi.fn(() => {
      const answer = Promise.withResolvers<StartTurnResult>();
      answers.push(answer);

      return answer.promise;
    }),
    async *watch(_id: string, _after: number, signal: AbortSignal) {
      while (!signal.aborted) {
        if (queue.length) {
          yield queue.shift();
          continue;
        }

        await new Promise<void>((resolve) => {
          wake = resolve;
          signal.addEventListener('abort', () => resolve(), { once: true });
        });
      }
    },
  };
  const open = () =>
    createSessionFeed(api as unknown as ManagedSessionsApi, 'session', 'actor', {
      getItem: (key) => data.get(key) ?? null,
      setItem: (key, value) => void data.set(key, value),
      removeItem: (key) => void data.delete(key),
    });
  const feed = open();
  feed.connect();
  await vi.waitFor(() => expect(feed.getSnapshot().connection).toBe('connected'));
  const push = (event: SessionChange | undefined) => {
    queue.push(event);
    wake?.();
  };

  /** The person's messages as the conversation shows them: the Runtime's, then the sent ones. */
  const messages = () => {
    const { snapshot, outgoing } = feed.getSnapshot();
    const entries = snapshot!.entries.filter((entry) => entry.kind === 'request');
    const waiting = (snapshot!.session.agentAttempt?.messages ?? []).filter(
      ({ messageId }) => !entries.some((entry) => entry.id === messageId),
    );

    return [
      ...entries.map(({ origin, text }) =>
        origin?.kind === 'specflow-step-brief' ? (origin.ownerNote ?? text.text) : text.text,
      ),
      ...waiting.map((message) => message.text),
      ...outgoing.map(({ entry }) => entry.text.text),
    ];
  };

  return {
    feed,
    /** Another view of the Session in the same browser: what it reads is what was stored. */
    open,
    answers,
    messages,
    serve: (next: SessionSnapshot) => {
      served = next;
      eventSeq = next.eventSeq;
    },
    reconnect: () => push(undefined),
    arrive: (...entries: ConversationEntry[]) => {
      eventSeq += 1;
      push({ sessionId: 'session', eventSeq, kind: 'conversation', changes: { entries } });
    },
    /** A live change that carries `projected`'s Session, as the Runtime read it. */
    project: (projected: SessionSnapshot, ...entries: ConversationEntry[]) => {
      eventSeq += 1;
      push({
        sessionId: 'session',
        eventSeq,
        kind: 'conversation',
        changes: {
          entries,
          projection: {
            session: projected.session,
            activeTurn: projected.activeTurn ?? null,
            currentActivity: null,
            interaction: null,
          },
        },
      });
    },
    write: (message: string) => {
      feed.setDraft(message);

      return feed.send();
    },
  };
}

const lost = new ApiError({
  kind: 'timeout',
  operation: 'sessions.start',
  outcome: 'unknown',
  retryable: true,
});

describe('a sent message in the conversation', () => {
  it.each(['before', 'after'])(
    'is there once in every state, its copy arriving %s the answer',
    async (order) => {
      const { feed, answers, messages, arrive, write } = await connected(
        session([request(1, 'Go on')]),
      );
      const seen = new Set<string>();
      feed.subscribe(() => {
        // The box and the conversation change together: the message is always in one of them.
        if (!feed.getSnapshot().draft) {
          seen.add(messages().join(', '));
        }
      });
      const copied = () =>
        vi.waitFor(() => expect(feed.getSnapshot().snapshot!.entries).toHaveLength(2));

      const sent = write('Go on');
      expect(messages()).toEqual(['Go on', 'Go on']);
      if (order === 'before') {
        arrive(request(2, 'Go on'));
        await copied();
        expect(feed.getSnapshot().sending).toBe(true);
      }

      answers[0]!.resolve({ turnId: 't2' });
      await sent;
      arrive(request(2, 'Go on'));
      await copied();
      expect([...seen]).toEqual(['Go on, Go on']);
      expect(feed.getSnapshot().outgoing).toEqual([]);
      feed.disconnect();
    },
  );

  it.each(['streamed', 'read again'])(
    'keeps the whole of a long message whose copy, %s, is a preview',
    async (how) => {
      const { feed, answers, messages, arrive, serve, reconnect, write } = await connected(
        session([]),
      );
      const long = 'Zażółć '.repeat(600);
      const sent = write(long);
      answers[0]!.resolve({ turnId: 't1' });
      await sent;
      const bytes = new TextEncoder().encode(long).length;
      const copy = request(1, '', {
        text: {
          text: long.slice(0, 1000),
          complete: false,
          content: { contentId: 'c1', revision: String(bytes), byteLength: bytes },
        },
      });
      if (how === 'streamed') {
        arrive(copy);
      } else {
        serve(session([copy], 1));
        reconnect();
      }

      await vi.waitFor(() => expect(feed.getSnapshot().outgoing).toEqual([]));
      expect(messages()).toEqual([long]);
      expect(feed.getSnapshot().snapshot!.entries[0]!.text.complete).toBe(true);
      feed.disconnect();
    },
  );

  it('replaces each of two equal messages to an attempt by its own copy', async () => {
    const { feed, answers, messages, arrive, serve, write } = await connected(session([], 0, []));
    const first = write('ok');
    serve(session([], 0, [{ id: 'm1', text: 'ok' }]));
    answers[0]!.resolve({ turnId: 't1', delivery: 'queued' });
    await first;
    // Sent before the first one was read as waiting.
    const second = write('ok');
    expect(messages()).toEqual(['ok', 'ok']);
    await vi.waitFor(() => expect(feed.getSnapshot().outgoing).toHaveLength(1));
    expect(messages()).toEqual(['ok', 'ok']);

    // The first is delivered under the same id: not the second one's copy.
    arrive(request(1, 'ok', { id: 'm1', delivery: 'delivered' }));
    await vi.waitFor(() => expect(feed.getSnapshot().snapshot!.entries).toHaveLength(1));
    expect(messages()).toEqual(['ok', 'ok']);

    serve(session([], 1, [{ id: 'm2', text: 'ok' }]));
    answers[1]!.resolve({ turnId: 't1', delivery: 'queued' });
    await second;
    await vi.waitFor(() => expect(feed.getSnapshot().outgoing).toEqual([]));
    expect(messages()).toEqual(['ok', 'ok']);
    feed.disconnect();
  });

  it.each(['before', 'after'])(
    'gives way to the note of the brief that made the stopped agent continue, %s the answer',
    async (order) => {
      const { feed, answers, messages, arrive, write } = await connected(
        session([request(1, 'Go on')], 0, [{ id: 'm1', text: 'Earlier' }], false),
      );
      const continued = () => {
        // The brief first, then the messages that waited.
        arrive(brief(2, 'Go on'), request(3, 'Earlier', { id: 'm1', turnId: 't2' }));

        return vi.waitFor(() => expect(feed.getSnapshot().snapshot!.entries).toHaveLength(3));
      };

      const sent = write('Go on');
      expect(messages()).toEqual(['Go on', 'Earlier', 'Go on']);
      // The agent is stopped: nothing to wait for.
      expect(feed.getSnapshot().outgoing).toMatchObject([{ queued: false }]);
      if (order === 'before') {
        await continued();
      }

      answers[0]!.resolve({ turnId: 't2', delivery: 'continued' });
      await sent;
      if (order === 'after') {
        expect(feed.getSnapshot().outgoing).toMatchObject([{ queued: false }]);
        await continued();
      }

      expect(messages()).toEqual(['Go on', 'Go on', 'Earlier']);
      expect(feed.getSnapshot().outgoing).toEqual([]);
      feed.disconnect();
    },
  );

  it('waits or continues the attempt as the Runtime answered, not as the press of Send found it', async () => {
    const stopped = await connected(session([], 0, [], false));
    const queued = stopped.write('One');
    stopped.answers[0]!.resolve({ turnId: 't1', delivery: 'queued' });
    await queued;
    expect(stopped.feed.getSnapshot().outgoing).toMatchObject([{ queued: true }]);
    stopped.feed.disconnect();

    const working = await connected(session([request(9, 'Earlier')], 0, []));
    const continued = working.write('One');
    expect(working.feed.getSnapshot().outgoing).toMatchObject([{ queued: true }]);
    working.answers[0]!.resolve({ turnId: 't1', delivery: 'continued' });
    await continued;
    expect(working.feed.getSnapshot().outgoing).toMatchObject([{ queued: false }]);
    // Another Turn's note is another message; its own Turn's is this one, wherever it stands.
    working.arrive(brief(5, 'Other'));
    await vi.waitFor(() => expect(working.messages()).toEqual(['Other', 'Earlier', 'One']));
    working.arrive(brief(1, 'One'));
    await vi.waitFor(() => expect(working.feed.getSnapshot().outgoing).toEqual([]));
    working.feed.disconnect();
  });

  it('keeps a waiting message through a live change read before it was sent', async () => {
    const before = session([], 0, []);
    const { feed, answers, messages, project, serve, write } = await connected(before);
    const seen = new Set<string>();
    const sent = write('Use the index');
    feed.subscribe(() => seen.add(messages().join(', ')));
    serve(session([], 0, [{ id: 'm1', text: 'Use the index' }]));
    answers[0]!.resolve({ turnId: 'running', delivery: 'queued' });
    await sent;
    await vi.waitFor(() => expect(feed.getSnapshot().outgoing).toEqual([]));

    project(before);
    await vi.waitFor(() => expect(feed.getSnapshot().snapshot!.eventSeq).toBe(1));
    expect(messages()).toEqual(['Use the index']);

    project(before, request(1, 'Use the index', { id: 'm1', delivery: 'delivered' }));
    await vi.waitFor(() => expect(feed.getSnapshot().snapshot!.entries).toHaveLength(1));
    expect(feed.getSnapshot().snapshot!.session.agentAttempt!.messages).toEqual([]);
    expect([...seen]).toEqual(['Use the index']);
    feed.disconnect();
  });

  it('gives way to a Session read after the Runtime accepted it, wherever its copy is', async () => {
    const { feed, answers, messages, serve, reconnect, write } = await connected(session([]));
    const sent = write('Go on');
    answers[0]!.resolve({ turnId: 't1' });
    await sent;
    expect(messages()).toEqual(['Go on']);
    serve(session([request(60, 'Later')], 60));
    reconnect();
    await vi.waitFor(() => expect(messages()).toEqual(['Later']));
    feed.disconnect();
  });

  it('leaves a Session archived meanwhile, back into its draft', async () => {
    const { feed, answers, messages, write } = await connected(session([]));
    const sent = write('Go on');
    answers[0]!.reject(
      new ApiError({
        kind: 'conflict',
        operation: 'sessions.start',
        outcome: 'not-applied',
        retryable: false,
        status: 409,
        code: 'SESSION_ARCHIVED',
      }),
    );
    await sent;
    expect(messages()).toEqual([]);
    expect(feed.getSnapshot()).toMatchObject({ draft: 'Go on', archivedRefusal: true });
    feed.disconnect();
  });

  it('is not shown beside a copy that arrived although the answer was lost', async () => {
    const { feed, answers, messages, arrive, write } = await connected(session([]));
    const sent = write('Go on');
    answers[0]!.reject(lost);
    await sent;
    expect(messages()).toEqual([]);
    arrive(request(1, 'Go on'));
    await vi.waitFor(() => expect(messages()).toEqual(['Go on']));
    const retried = feed.send();
    expect(messages()).toEqual(['Go on']);
    answers[1]!.resolve({ turnId: 't1' });
    await retried;
    expect(messages()).toEqual(['Go on']);
    feed.disconnect();
  });
});

describe('an answer to an artifact in the conversation', () => {
  const shown = {
    artifactId: '0b8f7c1e-5a52-4a5e-9d0c-3a8f0c5b7a11',
    version: 2,
    title: 'Moving a visit',
  };
  const answer = answerMessage('Answer to', shown, 'Twice.');
  const sentAnswers = (feed: SessionFeed) => Object.values(feed.getSnapshot().answers);

  it('is there at once, once, beside a draft that can be written on', async () => {
    const { feed, open, answers, messages, arrive } = await connected(session([]));
    feed.setDraft('A question');
    const sent = feed.send(undefined, answer);
    expect(messages()).toEqual([answer]);
    // Only what the Session took counts as sent.
    expect(sentAnswers(feed)).toEqual([]);
    expect(feed.getSnapshot()).toMatchObject({ sending: true, draft: 'A question' });

    feed.setDraft('A question, longer');
    expect(open().getSnapshot().draft).toBe('A question, longer');
    expect(await feed.send()).toBe('refused');
    expect(answers).toHaveLength(1);

    answers[0]!.resolve({ turnId: 't1' });
    expect(await sent).toBe('sent');
    expect(sentAnswers(feed)).toMatchObject([{ text: 'Twice.' }]);
    expect(messages()).toEqual([answer]);
    arrive(request(1, answer));
    await vi.waitFor(() => expect(feed.getSnapshot().outgoing).toEqual([]));
    expect(messages()).toEqual([answer]);
    expect(feed.getSnapshot().draft).toBe('A question, longer');
    expect(open().getSnapshot().draft).toBe('A question, longer');
    feed.disconnect();
  });

  it('waits for a working agent and is delivered under its own id', async () => {
    const { feed, answers, messages, arrive, serve } = await connected(session([], 0, []));
    const sent = feed.send(undefined, answer);
    expect(feed.getSnapshot().outgoing).toMatchObject([{ queued: true }]);
    serve(session([], 0, [{ id: 'm1', text: answer }]));
    answers[0]!.resolve({ turnId: 'running', delivery: 'queued' });
    await sent;
    await vi.waitFor(() => expect(feed.getSnapshot().outgoing).toEqual([]));
    expect(messages()).toEqual([answer]);
    arrive(request(1, answer, { id: 'm1', delivery: 'delivered' }));
    await vi.waitFor(() => expect(feed.getSnapshot().snapshot!.entries).toHaveLength(1));
    expect(messages()).toEqual([answer]);
    feed.disconnect();
  });

  it('gives way to the note of the brief that made the stopped agent continue', async () => {
    const { feed, answers, messages, arrive } = await connected(session([], 0, [], false));
    const sent = feed.send(undefined, answer);
    expect(feed.getSnapshot().outgoing).toMatchObject([{ queued: false }]);
    answers[0]!.resolve({ turnId: 't1', delivery: 'continued' });
    await sent;
    arrive(brief(1, answer));
    await vi.waitFor(() => expect(feed.getSnapshot().outgoing).toEqual([]));
    expect(messages()).toEqual([answer]);
    feed.disconnect();
  });

  it.each([
    ['refused', 'A question'],
    ['refused', ''],
    ['unconfirmed', 'A question'],
    ['unconfirmed', ''],
  ])('leaves the conversation when %s and never enters the draft "%s"', async (outcome, draft) => {
    const { feed, open, answers, messages } = await connected(session([]));
    feed.setDraft(draft);
    const untouched = () => {
      expect(messages()).toEqual([]);
      expect(feed.getSnapshot().draft).toBe(draft);
      expect(open().getSnapshot().draft).toBe(draft);
      expect(sentAnswers(feed)).toEqual([]);
    };

    const sent = feed.send(undefined, answer);
    answers[0]!.reject(
      outcome === 'unconfirmed'
        ? lost
        : new ApiError({
            kind: 'conflict',
            operation: 'sessions.start',
            outcome: 'not-applied',
            retryable: false,
            status: 409,
            code: 'TURN_CONFLICT',
          }),
    );
    expect(await sent).toBe(outcome);
    untouched();
    if (outcome === 'unconfirmed') {
      // The Session does not have it.
      await feed.checkUnconfirmed();
      untouched();
      expect(feed.getSnapshot().pending).toBeUndefined();
    }

    feed.disconnect();
  });

  it('stays out of another draft also when it is sent again after a reload', async () => {
    const { feed, open, answers } = await connected(session([]));
    feed.setDraft('A question');
    const sent = feed.send(undefined, answer);
    answers[0]!.reject(lost);
    await sent;
    feed.disconnect();

    const reloaded = open();
    const again = reloaded.send();
    expect(reloaded.getSnapshot()).toMatchObject({ sending: true, draft: 'A question' });
    answers[1]!.reject(lost);
    await again;
    expect(reloaded.getSnapshot().draft).toBe('A question');
    const confirmed = reloaded.send();
    answers[2]!.resolve({ turnId: 't1' });
    await confirmed;
    expect(reloaded.getSnapshot().draft).toBe('A question');
    expect(open().getSnapshot()).toMatchObject({ draft: 'A question' });
    expect(open().getSnapshot().pending).toBeUndefined();
  });
});
