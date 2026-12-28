import { describe, expect, it, vi } from 'vitest';

import {
  SPEC,
  cutShort,
  task,
  files,
  record,
  refused,
  Refusal,
  standing,
  switchOn,
  world,
  type Attempt,
} from './world.test-support';

describe('no start is made twice', () => {
  /** The Runtime stopped after the entry was written; what is on disk stays. */
  async function crashed(w: ReturnType<typeof world>, when: 'onSend' | 'onRecorded') {
    const loop = w.loop();
    await loop.set(SPEC, { state: 'on', tasks: ['a'], expectedRevision: 0 }, 'someone');
    const reached = Promise.withResolvers<void>();
    if (when === 'onSend') {
      w.state.onSend = () => {
        reached.resolve();

        return cutShort();
      };

      void loop.look(SPEC);
      await reached.promise;
      w.state.onSend = undefined;
    } else {
      // Recorded and its agent started, and nothing after that was written.
      const written = (await files().read(SPEC))!;
      await loop.look(SPEC);
      await files().write({
        ...written,
        pending: {
          requestId: w.sent[0]!.requestId,
          subject: task('a'),
          step: 'one',
          after: 0,
          session: { kind: 'fresh' },
        },
      });
    }

    expect((await record()).pending).toBeDefined();
    w.sent.length = 0;
  }

  it('starts once after a stop between the entry and the start', async () => {
    const w = world();
    await crashed(w, 'onSend');
    await w.loop().look(SPEC);
    expect(w.sent).toHaveLength(1);
    expect(w.attempts).toHaveLength(1);
    expect((await record()).pending).toBeUndefined();
  });

  it('starts nothing after a stop when the attempt was made', async () => {
    const w = world();
    await crashed(w, 'onRecorded');
    await w.loop().look(SPEC);
    expect(w.sent).toHaveLength(0);
    expect(await record()).toMatchObject({ started: [{ step: 'one', sequence: 1 }] });
  });

  it('counts a finished attempt as the old start and starts the step again only as a new one', async () => {
    const w = world(['one', 'one']);
    await crashed(w, 'onRecorded');
    w.finish();
    await w.loop().look(SPEC);
    expect(w.sent).toHaveLength(1);
    expect(w.sent[0]!.requestId).not.toBe(w.attempts[0]!.requestId);
    expect(await record()).toMatchObject({ started: [{ sequence: 1 }, { sequence: 2 }] });
  });

  it('completes an attempt whose Turn was never sent with the same request, once', async () => {
    const w = world();
    const loop = w.loop();
    w.state.onRecorded = () => {
      throw new Error('the Session could not be made');
    };

    await switchOn(loop);
    expect(w.sent).toHaveLength(2);
    expect(w.sent[1]!.requestId).toBe(w.sent[0]!.requestId);
    expect(w.attempts).toMatchObject([{ turn: 'working' }]);
    expect(await record()).toMatchObject({ standing: { kind: 'running' } });
  });

  it('gives up after that one time', async () => {
    const w = world();
    const loop = w.loop(files(), 10);
    w.state.onRecorded = () => {
      w.state.onSend = () => {
        throw new Error('still not');
      };

      throw new Error('the Session could not be made');
    };

    await switchOn(loop);
    await standing({ kind: 'stopped', cause: 'start-refused', source: 'attempt-1' });
    expect(w.sent).toHaveLength(2);
  });

  it.each([
    {
      cause: 'agent-limit',
      refusal: new Refusal('WORKFLOW_AGENT_UNAVAILABLE', {
        kind: 'unavailable',
        reason: 'agent-limit',
      }),
    },
    { cause: 'answer-saved', refusal: new Refusal('WORKFLOW_ANSWER_SAVED') },
  ])(
    'keeps the entry and tries again when it only has to wait ($cause)',
    async ({ cause, refusal }) => {
      const w = world();
      const loop = w.loop(files(), 10);
      w.state.onRecorded = () => {
        w.state.onSend = () => {
          throw refusal;
        };

        throw new Error('the Session could not be made');
      };

      await switchOn(loop);
      await standing({ kind: 'waiting', cause });
      expect((await record()).pending).toBeDefined();

      w.state.onSend = undefined;
      await standing({ kind: 'running' });
      expect(w.attempts).toMatchObject([{ turn: 'working' }]);
      expect(new Set(w.sent.map((entry) => entry.requestId)).size).toBe(1);
      expect((await record()).pending).toBeUndefined();
    },
  );

  it('says a start by hand without its Turn only when it is still so later', async () => {
    const w = world();
    const loop = w.loop();
    await loop.set(SPEC, { state: 'on', tasks: ['a'], expectedRevision: 0 }, 'someone');
    w.startByHand();
    w.attempts[0]!.turn = 'unsent';
    await loop.look(SPEC);
    await loop.look(SPEC);
    expect((await record()).standing).toBeUndefined();

    void w.loop(files(), 10).look(SPEC);
    await standing({ kind: 'stopped', cause: 'start-refused' });
  });

  it('never says that a start still being made stopped, and says it once that failed', async () => {
    const w = world();
    const loop = w.loop(files(), 10);
    await loop.set(SPEC, { state: 'on', tasks: ['a'], expectedRevision: 0 }, 'someone');
    w.startByHand();
    w.attempts[0]!.turn = 'starting';
    await loop.look(SPEC);
    const { views } = w.count;
    await vi.waitFor(() => expect(w.count.views).toBeGreaterThan(views + 2));
    expect((await record()).standing).toMatchObject({ kind: 'running' });

    // Nothing tells of the failure: the timer has to be running still.
    w.attempts[0]!.turn = 'unsent';
    await standing({ kind: 'stopped', cause: 'start-refused' });
  });

  it.each<[string, (w: ReturnType<typeof world>) => void, object]>([
    [
      'the agent of another Session asks the owner',
      // Of another Task in the choice; the start in hand is of `a`.
      (w) => {
        w.startByHand({ step: 'other', turn: 'asks' });
      },
      { standing: { kind: 'waiting', cause: 'agent-asks', source: 'attempt-1' } },
    ],
    [
      'a decision request holds the Task',
      (w) => {
        w.state.needs = { taskId: 'a', cause: 'decision-request', source: 'note-1' };
      },
      {
        standing: { kind: 'waiting', cause: 'tasks-need-you' },
        needsYou: [{ taskId: 'a', cause: 'decision-request', source: 'note-1' }],
      },
    ],
  ])('starts nothing when, while its check still runs, %s', async (_name, happens, said) => {
    const w = world();
    const loop = w.loop();
    const checking = Promise.withResolvers<void>();
    const answer = Promise.withResolvers<void>();
    w.state.onCheck = () => {
      checking.resolve();

      return answer.promise;
    };

    await loop.set(SPEC, { state: 'on', tasks: ['a', 'b'], expectedRevision: 0 }, 'someone');
    const looking = loop.look(SPEC);
    await checking.promise;
    happens(w);
    answer.resolve();
    await looking;
    expect(w.count.checks).toBe(1);
    expect(w.sent).toHaveLength(0);
    expect(await record()).toMatchObject({ ...said, started: [] });
    expect((await record()).pending).toBeUndefined();
  });

  it('lets a start made by hand at the same moment win', async () => {
    const w = world();
    const loop = w.loop();
    w.state.onSend = () => {
      w.state.onSend = undefined;
      w.startByHand();
    };

    await switchOn(loop);
    expect(w.attempts.map((entry) => entry.requestId)).toEqual(['by-hand']);
    expect(await record()).toMatchObject({ started: [] });
    expect((await record()).pending).toBeUndefined();

    w.finish();
    await loop.look(SPEC);
    expect(w.attempts.at(-1)).toMatchObject({ step: 'two' });
    expect(await record()).toMatchObject({ started: [{ step: 'two', sequence: 2 }] });
  });

  it.each<[string, Partial<Attempt>, object]>([
    ['whose agent works', {}, { kind: 'running' }],
    ['whose Turn was not sent', { turn: 'unsent' }, {}],
    ['of a person', { person: true }, { cause: 'tasks-need-you' }],
  ])(
    'takes no start by hand for its own after a stop in between: one %s',
    async (_name, by, said) => {
      const w = world();
      await crashed(w, 'onSend');
      w.startByHand(by);
      await w.loop().look(SPEC);
      expect(w.sent).toHaveLength(0);
      const { pending, started, standing: found } = await record();
      expect({ pending, started }).toEqual({ pending: undefined, started: [] });
      expect(found ?? {}).toMatchObject(said);
    },
  );

  it('sends nothing again when the owner continued the attempt while the start waited', async () => {
    const w = world();
    await crashed(w, 'onRecorded');
    w.attempts[0]!.turn = 'unsent';
    let reads = 0;
    w.state.onActivity = () => {
      // The look reads it first; the owner's Turn has run and ended by the second reading.
      if (++reads === 2) {
        w.attempts[0]!.turn = { end: { cause: 'failed' } };
      }
    };

    await w.loop().look(SPEC);
    expect(w.sent).toHaveLength(0);
    expect(w.attempts).toHaveLength(1);
    expect((await record()).pending).toBeUndefined();
    expect((await record()).standing).toMatchObject({ kind: 'stopped', source: 'attempt-1' });
  });

  it('neither repeats nor counts a start whose attempt has no journal any more', async () => {
    const w = world();
    await crashed(w, 'onRecorded');
    Object.assign(w.attempts[0]!, { turn: 'unsent', unrecorded: true });
    await w.loop().look(SPEC);
    expect(w.sent).toHaveLength(0);
    expect(w.attempts).toHaveLength(1);
    const { pending, started } = await record();
    expect({ pending, started }).toEqual({ pending: undefined, started: [] });
  });

  it.each<[string, Error]>([
    ['fails', new Error('still not')],
    ['is refused', new Refusal('WORKFLOW_AGENT_UNAVAILABLE', refused('provider-limit'))],
  ])('says at once that its second try %s, and why goes to the log', async (_name, error) => {
    const w = world();
    w.state.onRecorded = () => {
      w.state.onSend = () => {
        throw error;
      };

      throw new Error('the Session could not be made');
    };

    // No timer: nothing else would look again.
    await switchOn(w.loop());
    expect(await record()).toMatchObject({
      standing: { kind: 'stopped', cause: 'start-refused', source: 'attempt-1' },
      started: [{ sequence: 1 }],
    });
    expect((await record()).pending).toBeUndefined();
    expect(w.failures).toContain(error);
    expect(w.sent).toHaveLength(2);
  });

  it('goes by the agent when the second try fails after its Turn was sent', async () => {
    const w = world();
    w.state.onRecorded = () => {
      w.state.onSend = () => {
        w.attempts[0]!.turn = 'working';

        throw new Error('the answer was lost');
      };

      throw new Error('the Session could not be made');
    };

    await switchOn(w.loop());
    expect(await record()).toMatchObject({
      standing: { kind: 'running' },
      started: [{ sequence: 1 }],
    });
    expect(w.sent).toHaveLength(2);
  });

  it('says a start that keeps being refused, instead of repeating it for ever', async () => {
    const w = world();
    w.state.onSend = () => {
      throw new Refusal('WORKFLOW_ATTEMPT_MISMATCH');
    };

    await switchOn(w.loop());
    expect(w.sent.length).toBeLessThan(6);
    expect(await record()).toMatchObject({ standing: { kind: 'stopped', cause: 'start-refused' } });
    expect(w.attempts).toHaveLength(0);
  });
});
