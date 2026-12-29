import { describe, expect, it, vi } from 'vitest';

import { DAMAGED, type AutomationStore } from './store';
import {
  SPEC,
  blockDamagedCopy,
  damage,
  damagedCopy,
  files,
  quiet,
  record,
  standing,
  switchOn,
  world,
} from './world.test-support';

/** The files, whose reads fail while `locked`. */
function lockable() {
  const store = files();
  /** `failing`: the number of the one read that fails, counted by `reads`. */
  const lock = { locked: false, writes: 0, reads: 0, failing: 0 };

  return Object.assign(lock, {
    store: {
      ...store,
      read: (specId) => {
        lock.reads += 1;

        return lock.locked || lock.reads === lock.failing
          ? Promise.reject(Object.assign(new Error('locked'), { code: 'EBUSY' }))
          : store.read(specId);
      },
      write: (changed) => {
        lock.writes += 1;

        return store.write(changed);
      },
    } satisfies AutomationStore,
  });
}

const on = (expectedRevision: number, tasks = ['a']) =>
  ({ state: 'on', tasks, expectedRevision }) as const;

describe('a damaged record', () => {
  it('starts nothing, also after a restart, and is left as it is', async () => {
    const w = world();
    const loop = w.loop(files(), 10);
    await switchOn(loop);
    w.finish();
    await damage();
    await loop.look(SPEC);
    // Another loop over the same files: the Runtime was started again.
    await w.loop(files(), 10).lookAtAll();
    await quiet(w);
    expect(w.sent).toHaveLength(1);
    expect(await files().read(SPEC)).toBe(DAMAGED);
    // It is no failure that passes: nothing looks again.
    expect(w.failures).toEqual([]);
  });

  it('takes back a start that is being prepared', async () => {
    const w = world();
    const store = files();
    const loop = w.loop(store);
    await loop.set(SPEC, on(0), 'someone');
    w.state.onRead = async () => {
      w.state.onRead = undefined;
      await damage();
    };

    await loop.look(SPEC);
    expect(await store.read(SPEC)).toBe(DAMAGED);
    await loop.look(SPEC);
    expect(w.sent).toEqual([]);
  });

  it('is replaced when the owner switches automation on, which then works', async () => {
    const w = world();
    const loop = w.loop();
    await switchOn(loop);
    await damage();
    await loop.set(SPEC, on(0), 'another');
    expect(await damagedCopy()).toBe('{"version":1,');
    // The agent of before still works, and nothing is started beside it.
    await loop.look(SPEC);
    expect(w.sent).toHaveLength(1);
    expect(await record()).toMatchObject({ state: 'on', principal: 'another' });

    w.finish();
    await loop.look(SPEC);
    expect(w.sent).toHaveLength(2);
    // A good record that is replaced leaves the copy alone.
    expect(await damagedCopy()).toBe('{"version":1,');
  });

  it('is replaced also when its copy cannot be made', async () => {
    const loop = world().loop();
    await damage();
    await blockDamagedCopy();
    await loop.set(SPEC, on(0), 'someone');
    expect(await record()).toMatchObject({ state: 'on' });
  });

  it('refuses a change based on the record that was lost, and one of two made at once', async () => {
    const loop = world().loop();
    await loop.set(SPEC, on(0), 'someone');
    await damage();
    const conflict = { code: 'WORKFLOW_STATE_CONFLICT' };
    await expect(loop.set(SPEC, on(1, ['a', 'b']), 'late')).rejects.toMatchObject(conflict);

    // Which of the two comes first is open: each reads the file before it waits for its turn to write.
    const people = ['one', 'another'];
    const results = await Promise.allSettled([
      loop.set(SPEC, on(0), people[0]!),
      loop.set(SPEC, on(0, ['b']), people[1]!),
    ]);
    const made = results.findIndex(({ status }) => status === 'fulfilled');
    expect(results[1 - made]).toMatchObject({ status: 'rejected', reason: conflict });

    // A page that still shows the lost record has a revision the new one must not come to again.
    await expect(loop.set(SPEC, on(1, ['a', 'b']), 'late')).rejects.toMatchObject(conflict);
    const { revision, principal, scope } = await record();
    expect(principal).toBe(people[made]);
    const change = { state: 'paused', tasks: scope.tasks, expectedRevision: revision } as const;
    await loop.set(SPEC, change, 'someone');
    expect((await record()).revision).toBe(revision + 1);
  });

  it('can be switched off, but there is nothing to pause', async () => {
    const loop = world().loop();
    await damage();
    const change = { tasks: [], expectedRevision: 0 };
    await expect(loop.set(SPEC, { ...change, state: 'paused' }, 'someone')).rejects.toMatchObject({
      code: 'WORKFLOW_INPUT_INVALID',
    });
    expect(await files().read(SPEC)).toBe(DAMAGED);
    await loop.set(SPEC, { ...change, state: 'off' }, 'someone');
    expect(await record()).toMatchObject({ state: 'off', scope: { tasks: [] } });
  });
});

describe('a record that cannot be read now', () => {
  it('starts nothing and is never replaced, and automation goes on once it can be read', async () => {
    const w = world();
    const file = lockable();
    const loop = w.loop(file.store, 10);
    await switchOn(loop);
    expect(w.sent).toHaveLength(1);
    const before = await record();
    const { writes } = file;

    file.locked = true;
    w.finish();
    await loop.look(SPEC);
    for (const expectedRevision of [0, 1]) {
      for (const state of ['on', 'paused', 'off'] as const) {
        await expect(
          loop.set(SPEC, { state, tasks: ['b'], expectedRevision }, 'someone'),
        ).rejects.toMatchObject({ code: 'EBUSY' });
      }
    }

    await vi.waitFor(() => expect(w.failures.length).toBeGreaterThanOrEqual(3));
    expect(w.sent).toHaveLength(1);
    expect(file.writes).toBe(writes);
    expect(await record()).toEqual(before);

    // Without anybody asking: the timer looks again.
    file.locked = false;
    await vi.waitFor(() => expect(w.sent).toHaveLength(2));
    await standing({ kind: 'running' });
    expect(await record()).toMatchObject({ state: 'on', revision: before.revision });
  });

  it('is read again when only the last read of a look failed', async () => {
    const w = world();
    const file = lockable();
    const before = w.loop(file.store);
    await before.set(SPEC, on(0), 'someone');
    w.state.gitOperation = { kind: 'rebase', startedBy: 'git' };
    await before.look(SPEC);
    file.reads = 0;
    await before.look(SPEC);
    file.failing = file.reads;
    file.reads = 0;

    // The first look of a Runtime started again: it succeeds, and then cannot read what it waits for.
    await w.loop(file.store, 10).look(SPEC);
    expect(file.reads).toBe(file.failing);
    expect(w.failures).toEqual([]);

    w.state.gitOperation = undefined;
    await vi.waitFor(() => expect(w.sent).toHaveLength(1));
  });
});
