import { SpecificationError, type AgentOption } from '@nevo/specflow-engine';
import { describe, expect, it, vi } from 'vitest';

import {
  SPEC,
  task,
  available,
  files,
  pause,
  record,
  refused,
  Refusal,
  switchOn,
  world,
} from './world.test-support';

describe('an attempt that ends while its agent is read', () => {
  it('is never told by the agent of the next one', async () => {
    const w = world(['one', 'one', 'one']);
    const loop = w.loop();
    await switchOn(loop);
    w.state.onActivity = () => {
      w.state.onActivity = undefined;
      w.finish();
      w.startByHand({ turn: { end: { cause: 'provider-limit' } } });
    };

    await loop.look(SPEC);
    expect(await record()).toMatchObject({
      standing: { number: 2, cause: 'provider-limit', source: 'attempt-2' },
    });
  });

  it('is not said to have an unknown outcome', async () => {
    const w = world();
    const loop = w.loop();
    await switchOn(loop);
    w.state.onActivity = () => {
      w.state.onActivity = undefined;
      w.finish();
    };

    await loop.look(SPEC);
    expect(w.attempts.map((entry) => entry.step)).toEqual(['one', 'two']);
    expect(await record()).toMatchObject({ standing: { kind: 'running', number: 1 } });
  });
});

describe('a Git operation', () => {
  const operation = { kind: 'rebase', startedBy: 'git' } as const;

  it.each(['before the look', 'while the look reads'])(
    'that begins %s is waited for, and nothing of its records is kept',
    async (begins) => {
      const w = world();
      const loop = w.loop();
      w.state.needs = { taskId: 'a', cause: 'decision-request', source: 'note-1' };
      await switchOn(loop);
      const { standing, ...before } = await record();
      w.state.specificationReturn = 7;
      w.state.unreadable = new SpecificationError('SPEC_NOT_FOUND', 'none');
      if (begins === 'before the look') {
        w.state.gitOperation = operation;
      } else {
        w.state.onRead = () => {
          w.state.gitOperation = operation;
        };
      }

      for (let look = 0; look < 4; look += 1) {
        await loop.look(SPEC);
      }

      const { standing: waits, ...during } = await record();
      expect(during).toEqual(before);
      expect(waits).toMatchObject({
        number: standing!.number + 1,
        kind: 'waiting',
        cause: 'git-operation-in-progress',
      });
      expect(w.failures).toEqual([]);

      Object.assign(w.state, {
        specificationReturn: 0,
        unreadable: undefined,
        gitOperation: undefined,
        onRead: undefined,
        needs: undefined,
      });
      await loop.look(SPEC);
      expect(w.sent).toHaveLength(1);
      expect(await record()).toMatchObject({ state: 'on', standing: { kind: 'running' } });
    },
  );

  it('leaves the record of a paused automation as it is', async () => {
    const w = world();
    const loop = w.loop();
    await switchOn(loop);
    const paused = await pause(loop);
    w.state.gitOperation = operation;
    w.state.unreadable = new SpecificationError('SPEC_NOT_FOUND', 'none');
    await loop.look(SPEC);
    expect(await record()).toEqual(paused);
  });
});

describe('stops', () => {
  it.each(['asks', 'asks for its Task'] as const)(
    'goes on by itself after the answer (%s)',
    async (turn) => {
      const w = world();
      const loop = w.loop();
      await switchOn(loop);
      w.attempts[0]!.turn = turn;
      await loop.look(SPEC);
      expect(await record()).toMatchObject({ standing: { kind: 'waiting', cause: 'agent-asks' } });

      w.finish();
      await loop.look(SPEC);
      expect(w.attempts).toHaveLength(2);
    },
  );

  it('goes on by itself once the unknown outcome of its agent is settled', async () => {
    const w = world();
    const loop = w.loop();
    await switchOn(loop);
    w.attempts[0]!.turn = { turn: 'unknown' };
    await loop.lookAtAll();
    expect(w.sent).toHaveLength(1);
    expect(await record()).toMatchObject({
      state: 'on',
      standing: { kind: 'stopped', cause: 'agent-outcome-unknown' },
    });

    // Settled late (Sessions announce it as the end of a Turn): the step the agent finished counts.
    w.finish();
    await loop.lookAtAll();
    expect(w.attempts.map((entry) => entry.step)).toEqual(['one', 'two']);
    expect(await record()).toMatchObject({ standing: { kind: 'running' } });
  });

  it('never resumes an ended attempt, and keeps its cause and number over a restart', async () => {
    const w = world();
    await switchOn(w.loop());
    w.attempts[0]!.turn = { end: { cause: 'runtime-interrupted' } };
    await w.loop().lookAtAll();
    const first = await record();
    expect(first.standing).toMatchObject({
      number: 2,
      kind: 'stopped',
      cause: 'agent-interrupted',
      source: 'attempt-1',
    });

    await w.loop().lookAtAll();
    expect(await record()).toEqual(first);
    expect(w.sent).toHaveLength(1);
  });

  it('blames no agent for a start that a Git operation cut short', async () => {
    const w = world();
    await switchOn(w.loop());
    w.attempts[0]!.turn = { end: { cause: 'git-operation-in-progress' } };
    await w.loop().lookAtAll();

    expect((await record()).standing).toMatchObject({ kind: 'stopped', cause: 'start-refused' });
    expect(w.sent).toHaveLength(1);
  });

  it('leaves a Task without a default agent to the owner', async () => {
    const w = world();
    w.state.option = {
      ...available,
      launch: { archetype: 'any', provider: '', model: '' },
      providerRequired: true,
    };
    const loop = w.loop();
    await switchOn(loop);
    expect(w.sent).toHaveLength(0);
    expect(await record()).toMatchObject({
      standing: { kind: 'waiting', cause: 'tasks-need-you' },
      needsYou: [{ taskId: 'a', cause: 'agent-not-chosen' }],
    });

    let checked: Awaited<ReturnType<typeof record>> | undefined;
    w.state.onCheck = async () => {
      checked = await record();
    };

    await loop.look(SPEC);
    expect(checked).toMatchObject({ queued: [] });
  });

  it.each(['its check', 'its start'])(
    'starts a Task with another agent while the provider of the first refuses at %s',
    async (at) => {
      const w = world();
      const loop = w.loop();
      w.state.other = available;
      if (at === 'its check') {
        w.state.option = refused('provider-limit');
      } else {
        w.state.onSend = () => {
          if (w.sent.length === 1) {
            throw new Refusal('WORKFLOW_AGENT_UNAVAILABLE', refused('provider-limit'));
          }
        };
      }

      await switchOn(loop);
      expect(w.sent.at(-1)).toMatchObject({ subject: task('b') });
      expect(await record()).toMatchObject({ standing: { kind: 'running' }, needsYou: [] });
      expect((await record()).pending?.subject ?? task('b')).toEqual(task('b'));

      // Nothing else is left to start: now the limit is what is said.
      w.state.option = refused('provider-limit');
      w.finish();
      await loop.look(SPEC);
      expect(await record()).toMatchObject({
        standing: { kind: 'stopped', cause: 'provider-limit' },
        needsYou: [],
        queued: ['a'],
      });

      w.state.option = available;
      await loop.look(SPEC);
      expect(w.sent.at(-1)).toMatchObject({ subject: task('a') });
    },
  );

  it.each(['agent-unavailable', 'provider-limit'] as const)(
    'has the providers read again now and then while it waits for one (%s), and starts by itself',
    async (cause) => {
      const w = world();
      w.state.option = refused(cause);
      await switchOn(w.loop(undefined, 10));
      expect(w.count.rechecks).toBe(1);

      // The timer goes on, but not every look of it reads the providers.
      const { checks } = w.count;
      await vi.waitFor(() => expect(w.count.checks).toBeGreaterThan(checks + 2));
      expect(w.count.rechecks).toBe(1);
      expect((await record()).standing).toMatchObject({ kind: 'stopped', cause, number: 1 });

      w.state.now = '2026-12-24T12:05:00.000Z';
      await vi.waitFor(() => expect(w.count.rechecks).toBe(2));

      // A clock set back does not end the readings.
      w.state.now = '2026-12-24T11:05:00.000Z';
      await vi.waitFor(() => expect(w.count.rechecks).toBe(3));

      // What that reading or the reset changed is seen by the next look.
      w.state.option = available;
      await vi.waitFor(() => expect(w.sent).toHaveLength(1));
    },
  );

  it.each<[string, AgentOption, object]>([
    ['another Task goes on', available, { kind: 'running' }],
    [
      'something else holds the next Task',
      { kind: 'unavailable', reason: 'checkout-busy' },
      { cause: 'checkout-busy' },
    ],
  ])('has them read again also while %s', async (_name, other, said) => {
    const w = world();
    w.state.option = refused('provider-limit');
    w.state.other = other;
    await switchOn(w.loop());
    expect(w.count.rechecks).toBe(1);
    expect((await record()).standing).toMatchObject(said);
  });

  it.each([
    ['every agent has used its limit', { cause: 'limits-used-up' as const }],
    [
      'every agent but the author of the judged work has',
      { cause: 'none-suitable' as const, suitableAfterLimit: true as const },
    ],
  ])('stops while %s, and starts after the reset', async (_name, why) => {
    const w = world();
    const loop = w.loop();
    w.state.option = {
      ...available,
      launch: { archetype: 'any', provider: '', model: '' },
      providerRequired: true,
      recommendation: {
        state: 'none',
        ...why,
        excluded: [{ provider: 'one', reason: 'limit-used-up' }],
      },
    };
    await switchOn(loop);
    expect(w.sent).toHaveLength(0);
    const { standing, needsYou } = await record();
    expect(standing).toMatchObject({ kind: 'stopped', cause: 'provider-limit' });
    expect(needsYou).toEqual([]);

    w.state.option = available;
    await loop.look(SPEC);
    expect(w.sent).toHaveLength(1);
  });

  it.each([
    ['checkout-busy', {}, 'waiting', 'checkout-busy'],
    [
      'checkout-busy',
      { holder: { kind: 'agent-outcome-unknown', redacted: true } },
      'stopped',
      'agent-outcome-unknown',
    ],
    ['checkout-busy', { cause: 'holder-outcome-unknown' }, 'stopped', 'agent-outcome-unknown'],
    ['agent-limit', {}, 'waiting', 'agent-limit'],
    ['agent-limit', { cause: 'holder-outcome-unknown' }, 'stopped', 'agent-outcome-unknown'],
    ['provider-not-ready', { checking: true }, 'waiting', 'provider-checking'],
    ['provider-not-ready', { cause: 'provider-limit' }, 'stopped', 'provider-limit'],
    ['provider-not-ready', { cause: 'agent-unavailable' }, 'stopped', 'agent-unavailable'],
    ['dirty-baseline', {}, 'stopped', 'uncommitted-changes'],
  ])('holds a start for %s %o', async (reason, extra, kind, cause) => {
    const w = world();
    const loop = w.loop();
    w.state.option = { kind: 'unavailable', reason, ...extra } as AgentOption;
    await switchOn(loop);
    expect(w.sent).toHaveLength(0);
    expect(await record()).toMatchObject({ standing: { kind, cause } });

    w.state.option = available;
    await loop.look(SPEC);
    expect(w.sent).toHaveLength(1);
  });

  it('waits for the end of a Git operation, says so once, and then starts the step itself', async () => {
    const w = world();
    const loop = w.loop();
    w.state.option = { kind: 'unavailable', reason: 'git-operation-in-progress' };
    await switchOn(loop);
    const { standing } = await record();
    expect(standing).toMatchObject({ kind: 'waiting', cause: 'git-operation-in-progress' });

    await loop.look(SPEC);
    expect((await record()).standing).toEqual(standing);
    expect(w.sent).toHaveLength(0);

    w.state.option = available;
    await loop.look(SPEC);
    expect(w.sent).toHaveLength(1);
  });

  it('starts nothing for a person who may not run agents any more', async () => {
    const w = world();
    w.state.manage = false;
    await switchOn(w.loop());
    expect(w.sent).toHaveLength(0);
    expect(await record()).toMatchObject({ standing: { kind: 'stopped', cause: 'not-allowed' } });
  });

  it('starts nothing when that right is taken away while the start is prepared', async () => {
    const w = world();
    w.state.onCheck = () => {
      w.state.manage = false;
    };

    await switchOn(w.loop());
    expect(w.sent).toHaveLength(0);
    const { pending, standing: said } = await record();
    expect(pending).toBeUndefined();
    expect(said).toMatchObject({ kind: 'stopped', cause: 'not-allowed' });
  });

  it('takes back a start under way when that right is taken away', async () => {
    const w = world();
    w.state.onSend = () => {
      w.state.manage = false;
    };

    await switchOn(w.loop());
    expect(w.sent).toHaveLength(1);
    expect(w.attempts).toHaveLength(0);
    const { pending, standing: said } = await record();
    expect(pending).toBeUndefined();
    expect(said).toMatchObject({ kind: 'stopped', cause: 'not-allowed' });
    expect(w.failures).toEqual([]);
  });

  it('starts nothing for a Task taken out of the choice while its start is prepared', async () => {
    const w = world();
    const loop = w.loop();
    w.state.onCheck = async () => {
      w.state.onCheck = undefined;
      const { revision } = await record();
      await loop.set(SPEC, { state: 'on', tasks: ['b'], expectedRevision: revision }, 'someone');
    };

    await switchOn(loop);
    expect(w.sent).toHaveLength(0);
    expect(await record()).toMatchObject({ state: 'on', scope: { tasks: ['b'] } });
    expect((await record()).pending).toBeUndefined();
  });

  it('has no standing from a switch-on until the first look, which counts on', async () => {
    const w = world();
    const loop = w.loop();
    w.state.option = refused('provider-limit');
    await switchOn(loop);
    expect((await record()).standing).toMatchObject({ cause: 'provider-limit', number: 1 });

    const again = { state: 'on' as const, tasks: ['a'], expectedRevision: 1 };
    expect(await loop.set(SPEC, again, 'someone')).not.toHaveProperty('standing');
    await loop.look(SPEC);
    expect((await record()).standing).toMatchObject({ cause: 'provider-limit', number: 2 });

    // A pause keeps what was found.
    expect((await pause(loop)).standing).toMatchObject({ number: 2 });
  });

  it('says that the first look after each switch-on failed, however often it failed before', async () => {
    const w = world();
    const loop = w.loop();
    await loop.set(SPEC, { state: 'on', tasks: ['a'], expectedRevision: 0 }, 'someone');
    w.state.unreadable = new Error('git');
    for (let look = 1; look <= 5; look += 1) {
      await loop.look(SPEC);
      expect((await record()).standing).toMatchObject({ cause: 'look-failed', number: 1 });
    }

    w.state.unreadable = undefined;
    await loop.set(SPEC, { state: 'on', tasks: ['a'], expectedRevision: 1 }, 'someone');
    w.state.unreadable = new Error('git');
    await loop.look(SPEC);
    expect((await record()).standing).toMatchObject({ cause: 'look-failed', number: 2 });
    expect(w.failures).toHaveLength(3);
  });

  it('counts another request as another standing', async () => {
    const w = world();
    const loop = w.loop();
    w.state.needs = { taskId: 'a', cause: 'decision-request', source: 'note-1' };
    await switchOn(loop);
    await loop.look(SPEC);
    expect((await record()).standing?.number).toBe(1);

    w.state.needs = { taskId: 'a', cause: 'decision-request', source: 'note-2' };
    await loop.look(SPEC);
    expect((await record()).standing?.number).toBe(2);
  });

  it('reports a look that failed and does not reject', async () => {
    const w = world();
    const store = files();
    const loop = w.loop({ ...store, read: () => Promise.reject(new Error('disk')) });
    await loop.look(SPEC);
    expect(w.failures).toHaveLength(1);
  });
});
