import { describe, expect, it, vi } from 'vitest';

import {
  SPEC,
  available,
  files,
  pause,
  quiet,
  record,
  refused,
  standing,
  switchOn,
  world,
} from './world.test-support';

describe('the timer', () => {
  it('sees what another process changed, and stops once an agent works', async () => {
    const w = world();
    w.state.needs = { taskId: 'a', cause: 'awaiting-confirmation' };
    await switchOn(w.loop(files(), 10));
    expect(w.sent).toHaveLength(0);

    w.state.needs = undefined;
    await standing({ kind: 'running' });
    expect(w.sent).toHaveLength(1);
    await quiet(w);
  });

  it('does not run while automation is paused or off', async () => {
    const w = world();
    const loop = w.loop(files(), 10);
    w.state.needs = { taskId: 'a', cause: 'awaiting-confirmation' };
    await switchOn(loop);
    await pause(loop);
    await quiet(w);

    const { revision } = await record();
    await loop.set(SPEC, { state: 'off', tasks: ['a'], expectedRevision: revision }, 'someone');
    await quiet(w);
  });

  it('keeps what it said through two failed looks and says the third', async () => {
    const w = world();
    // Without the timer: its looks would count too.
    const loop = w.loop();
    w.state.option = refused('provider-limit');
    await switchOn(loop);
    w.state.unreadable = new Error('disk');
    for (const cause of ['provider-limit', 'provider-limit', 'look-failed']) {
      await loop.look(SPEC);
      expect((await record()).standing).toMatchObject({ cause });
    }
  });

  it('looks again after failed looks, until one succeeds', async () => {
    const w = world();
    const loop = w.loop(files(), 10);
    w.state.option = refused('provider-limit');
    await switchOn(loop);
    w.state.unreadable = new Error('disk');
    await standing({ kind: 'stopped', cause: 'look-failed' });
    w.state.option = available;

    w.state.unreadable = undefined;
    await standing({ kind: 'running' });
    expect(w.sent).toHaveLength(1);
    // The same failure is not logged every minute.
    expect(w.failures).toHaveLength(3);
  });

  it('checks a start that uncommitted changes refused again only once they changed', async () => {
    const w = world();
    w.state.option = { kind: 'unavailable', reason: 'dirty-baseline' };
    await switchOn(w.loop(files(), 10));
    const looked = w.count.views;
    await vi.waitFor(() => expect(w.count.views).toBeGreaterThan(looked + 5));
    // The first one, and one that learned the state of the checkout.
    expect(w.count.checks).toBe(2);

    w.state.option = available;
    w.state.changes = 'none';
    await standing({ kind: 'running' });
  });
});
