import { describe, expect, it, vi } from 'vitest';

import type { AutomationLoop } from './loop';
import {
  SPEC,
  cutShort,
  task,
  available,
  files,
  pause,
  record,
  switchOn,
  world,
} from './world.test-support';

describe('automation of a Specification', () => {
  it('starts one step after another with the recommended agent and switches itself off at the end', async () => {
    const w = world();
    const loop = w.loop();
    await switchOn(loop);
    expect(w.sent).toMatchObject([
      {
        subject: task('a'),
        principal: 'someone',
        expected: { step: 'one', after: 0 },
        session: { kind: 'fresh' },
        provider: 'p',
        model: 'm',
        effort: 'high',
        asRecommended: true,
      },
    ]);
    expect(await record()).toMatchObject({ state: 'on', standing: { kind: 'running', number: 1 } });

    w.finish();
    await loop.look(SPEC);
    expect(w.attempts.map((entry) => entry.step)).toEqual(['one', 'two']);

    w.finish();
    await loop.look(SPEC);
    expect(await record()).toMatchObject({
      state: 'off',
      standing: { kind: 'finished', number: 2 },
      progress: { completed: 1, total: 1 },
      started: [{ sequence: 1 }, { sequence: 2 }],
    });
    expect(w.sent).toHaveLength(2);
  });

  it('shows the end of a step before the check of the next start, and counts each start', async () => {
    const w = world();
    const loop = w.loop();
    await switchOn(loop);
    expect(await record()).toMatchObject({ queued: [], started: [{ sequence: 1 }] });

    let checked: Awaited<ReturnType<typeof record>> | undefined;
    w.state.onCheck = async () => {
      checked = await record();
    };

    w.finish();
    await loop.look(SPEC);
    expect(checked).toMatchObject({
      queued: ['a'],
      started: [{ sequence: 1 }],
      standing: { kind: 'running', number: 1 },
    });
    expect(await record()).toMatchObject({
      queued: [],
      started: [{ sequence: 1 }, { sequence: 2 }],
      standing: { kind: 'running', number: 1 },
    });
  });

  it('continues a Session without naming its agent', async () => {
    const w = world();
    w.state.option = {
      ...available,
      session: {
        preferred: { kind: 'reuse', sessionId: 's' },
        canStartFresh: true,
        canReuseCurrent: true,
        reuse: [],
      },
    };
    await switchOn(w.loop());
    expect(w.sent[0]).toMatchObject({ session: { kind: 'reuse', sessionId: 's' } });
    expect(w.sent[0]).not.toHaveProperty('provider');
  });

  it('makes one start for looks at the same time', async () => {
    const w = world();
    const loop = w.loop();
    await loop.set(SPEC, { state: 'on', tasks: ['a'], expectedRevision: 0 }, 'someone');
    await Promise.all([loop.look(SPEC), loop.lookAtAll(), loop.look(SPEC)]);
    expect(w.sent).toHaveLength(1);
  });
});

it('sees a Turn that ends while a look is being put away', async () => {
  const w = world();
  const store = files();
  const reads = { count: 0, holdAt: 0, held: () => undefined as void, release: Promise.resolve() };
  const loop = w.loop({
    ...store,
    async read(specId) {
      reads.count += 1;
      if (reads.count === reads.holdAt) {
        reads.held();
        await reads.release;
      }

      return store.read(specId);
    },
  });
  await switchOn(loop);
  expect(w.sent).toHaveLength(1);
  // A look while the agent works, to know which read of it is the last.
  reads.count = 0;
  await loop.look(SPEC);
  const held = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  Object.assign(reads, {
    holdAt: reads.count,
    count: 0,
    held: held.resolve,
    release: release.promise,
  });
  const looking = loop.look(SPEC);
  await held.promise;
  w.finish();
  const ended = loop.look(SPEC);
  release.resolve();
  await Promise.all([looking, ended]);
  expect(w.attempts.map((entry) => entry.step)).toEqual(['one', 'two']);
});

describe('Pause', () => {
  it('lets a working agent finish and starts nothing after it, also after a restart', async () => {
    const w = world();
    const loop = w.loop();
    await switchOn(loop);
    await pause(loop);
    expect(w.attempts).toMatchObject([{ turn: 'working' }]);

    w.finish();
    await loop.look(SPEC);
    await w.loop().lookAtAll();
    expect(w.sent).toHaveLength(1);
    expect(await record()).toMatchObject({ state: 'paused', pausedBy: 'owner' });
  });

  it('wins between the decision and the start', async () => {
    const w = world();
    const loop = w.loop();
    w.state.onCheck = async () => {
      await pause(loop);
    };

    await switchOn(loop);
    expect(w.sent).toHaveLength(0);
    expect((await record()).pending).toBeUndefined();
  });

  it('wins while the start is prepared, for the next step too', async () => {
    const w = world();
    const loop = w.loop();
    await switchOn(loop);
    w.finish();
    w.state.onCheck = async () => {
      w.state.onCheck = undefined;
      await pause(loop);
    };

    await loop.look(SPEC);
    await loop.look(SPEC);
    expect(w.sent).toHaveLength(1);
    expect(await record()).toMatchObject({ state: 'paused' });
  });

  it.each<[string, (loop: AutomationLoop, revision: number) => Promise<unknown>, object]>([
    ['paused', (loop) => pause(loop), { state: 'paused' }],
    [
      'switched off',
      (loop, expectedRevision) =>
        loop.set(SPEC, { state: 'off', tasks: ['a'], expectedRevision }, 'someone'),
      { state: 'off' },
    ],
    [
      'given another choice',
      (loop, expectedRevision) =>
        loop.set(SPEC, { state: 'on', tasks: ['b'], expectedRevision }, 'someone'),
      { state: 'on', scope: { tasks: ['b'] } },
    ],
  ])('takes back a start under way when automation is %s', async (_name, change, after) => {
    const w = world();
    const loop = w.loop();
    w.state.onSend = async () => {
      w.state.onSend = undefined;
      const stored = await record();
      expect(stored.pending).toBeDefined();
      await change(loop, stored.revision);
    };

    await switchOn(loop);
    await loop.look(SPEC);
    expect(w.sent).toHaveLength(1);
    expect(w.attempts).toHaveLength(0);
    const stored = await record();
    expect(stored).toMatchObject({ ...after, started: [] });
    expect(stored.pending).toBeUndefined();
    expect(stored.standing?.kind).not.toBe('stopped');
    expect(w.failures).toEqual([]);
  });

  it('lets a start go on whose attempt is recorded', async () => {
    const w = world();
    const loop = w.loop();
    let paused: Promise<unknown> | undefined;
    w.state.onRecorded = () => {
      paused = pause(loop);
    };

    await switchOn(loop);
    await paused;
    await loop.look(SPEC);
    expect(w.attempts).toMatchObject([{ turn: 'working' }]);
    expect(await record()).toMatchObject({ state: 'paused' });
  });

  it('says that a start is still being made until its agent works, without Continue', async () => {
    const w = world();
    const loop = w.loop();
    const recorded = Promise.withResolvers<void>();
    const launch = Promise.withResolvers<void>();
    w.state.onRecorded = () => {
      recorded.resolve();

      return launch.promise;
    };

    const looking = switchOn(loop);
    await recorded.promise;
    await pause(loop);
    expect(loop.starting(SPEC)).toBe(true);

    launch.resolve();
    await looking;
    expect(loop.starting(SPEC)).toBe(false);
    expect(await record()).toMatchObject({ state: 'paused' });

    // The start counts once automation goes on.
    await switchOn(loop, (await record()).revision);
    expect(await record()).toMatchObject({ started: [{ sequence: 1 }] });
    expect(w.sent).toHaveLength(1);
  });

  it('sends nothing for a start a stop cut short, until Continue completes it', async () => {
    const w = world();
    const loop = w.loop();
    w.state.onRecorded = () => {
      w.state.onRecorded = undefined;

      return cutShort();
    };

    void switchOn(loop);
    await vi.waitFor(() => expect(w.attempts).toHaveLength(1));
    await pause(loop);

    const next = w.loop();
    await next.lookAtAll();
    expect(next.starting(SPEC)).toBe(false);
    expect(w.sent).toHaveLength(1);

    await switchOn(next, (await record()).revision);
    expect(w.sent.map(({ requestId }) => requestId)).toEqual(
      Array(2).fill(w.attempts[0]!.requestId),
    );
    expect(w.attempts).toMatchObject([{ turn: 'working' }]);
    expect(await record()).toMatchObject({ started: [{ sequence: 1 }] });
  });

  it('is ended by the owner alone', async () => {
    const w = world();
    const loop = w.loop();
    await switchOn(loop);
    await pause(loop);
    w.finish();
    await switchOn(loop, 2);
    expect(w.attempts).toHaveLength(2);
  });

  it('follows a return of the Specification, and stays when the work is prepared again', async () => {
    const w = world();
    const loop = w.loop();
    await switchOn(loop);
    w.finish();
    w.state.specificationReturn = 7;
    await loop.look(SPEC);
    await loop.look(SPEC);
    expect(w.sent).toHaveLength(1);
    expect(await record()).toMatchObject({
      state: 'paused',
      pausedBy: 'specification-returned',
      standing: { kind: 'stopped', cause: 'specification-returned' },
    });

    await switchOn(loop, (await record()).revision);
    expect(w.sent).toHaveLength(2);
  });
});
