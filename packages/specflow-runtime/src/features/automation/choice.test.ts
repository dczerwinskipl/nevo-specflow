import { SpecificationError } from '@nevo/specflow-engine';
import { describe, expect, it } from 'vitest';

import { SPEC, files, record, switchOn, world } from './world.test-support';

describe('a Specification that does not exist', () => {
  const missing = new SpecificationError('SPEC_NOT_FOUND', 'none');

  it('is refused, whatever the change, and nothing is written', async () => {
    const w = world();
    w.state.unreadable = missing;
    for (const state of ['on', 'paused', 'off'] as const) {
      await expect(
        w.loop().set(SPEC, { state, tasks: [], expectedRevision: 0 }, 'someone'),
      ).rejects.toBe(missing);
    }

    expect(await files().list()).toEqual([]);
  });

  it('switches automation off', async () => {
    const w = world();
    const loop = w.loop();
    await switchOn(loop);
    w.state.unreadable = missing;
    await loop.look(SPEC);
    expect(await record()).toMatchObject({ state: 'off', revision: 2 });
    expect(w.failures).toEqual([]);
  });
});

describe('the choice', () => {
  it('refuses a Task that is not approved, an unknown one, none, and an old revision', async () => {
    const loop = world().loop();
    const set = (tasks: string[], expectedRevision = 0) =>
      loop.set(SPEC, { state: 'on', tasks, expectedRevision }, 'someone');
    await expect(set(['draft'])).rejects.toMatchObject({ code: 'WORKFLOW_INPUT_INVALID' });
    await expect(set(['other'])).rejects.toMatchObject({ code: 'WORKFLOW_INPUT_INVALID' });
    await expect(set([])).rejects.toMatchObject({ code: 'WORKFLOW_INPUT_INVALID' });
    await expect(set(['a'], 4)).rejects.toMatchObject({ code: 'WORKFLOW_STATE_CONFLICT' });
    expect(await files().list()).toEqual([]);
  });

  it('counts the completed Tasks again when the choice changes, and only then', async () => {
    const w = world(['one']);
    const loop = w.loop();
    const change = async (state: 'on' | 'paused' | 'off', tasks: string[]) => {
      const { revision } = await record();
      const { progress } = await loop.set(
        SPEC,
        { state, tasks, expectedRevision: revision },
        'someone',
      );
      expect(progress.completed).toBeLessThanOrEqual(progress.total);

      return progress;
    };

    await loop.set(SPEC, { state: 'on', tasks: ['a', 'b'], expectedRevision: 0 }, 'someone');
    await loop.look(SPEC);
    await change('paused', ['a', 'b']);
    w.finish();
    await loop.look(SPEC);
    expect((await record()).progress).toEqual({ completed: 1, total: 2 });

    // Neither waits for the workflow, which may not even be readable.
    w.state.unreadable = new Error('git');
    expect(await change('paused', ['a', 'b'])).toEqual({ completed: 1, total: 2 });
    expect(await change('off', ['b', 'a'])).toEqual({ completed: 1, total: 2 });

    w.state.unreadable = undefined;
    expect(await change('on', ['a', 'b'])).toEqual({ completed: 1, total: 2 });
    expect(await change('paused', ['b'])).toEqual({ completed: 0, total: 1 });
    expect(await change('paused', ['b', 'a'])).toEqual({ completed: 1, total: 2 });
    expect(await change('off', [])).toEqual({ completed: 0, total: 0 });
  });

  it('is not judged by the records of a Git operation, and nothing is written', async () => {
    const w = world();
    const loop = w.loop();
    await switchOn(loop);
    const before = await record();
    const set = (state: 'on' | 'paused', tasks: string[], expectedRevision = 1) =>
      loop.set(SPEC, { state, tasks, expectedRevision }, 'someone');
    const refusal = {
      code: 'WORKFLOW_GIT_OPERATION_IN_PROGRESS',
      operation: { kind: 'rebase', startedBy: 'git' },
    };
    const operation = { kind: 'rebase', startedBy: 'git' } as const;
    w.state.gitOperation = operation;
    await expect(set('on', ['a'])).rejects.toMatchObject(refusal);
    await expect(set('paused', ['a', 'b'])).rejects.toMatchObject(refusal);

    // It begins while the workflow is read.
    w.state.gitOperation = undefined;
    w.state.onRead = () => {
      w.state.gitOperation = operation;
    };

    await expect(set('on', ['a', 'b'])).rejects.toMatchObject(refusal);
    expect(await record()).toEqual(before);

    // The owner can always stop it.
    expect(await set('paused', ['a'])).toMatchObject({ state: 'paused' });
  });

  it('keeps the person of the last switch-on when another one pauses', async () => {
    const loop = world().loop();
    await switchOn(loop);
    const paused = await loop.set(
      SPEC,
      { state: 'paused', tasks: ['a'], expectedRevision: 1 },
      'another',
    );
    expect(paused.principal).toBe('someone');
  });
});
