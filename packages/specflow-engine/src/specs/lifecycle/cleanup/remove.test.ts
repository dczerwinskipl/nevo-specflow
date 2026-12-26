import { describe, expect, it } from 'vitest';

import type { WorktreeContents } from './classify';
import { removeWorktreeFolder, restoreWorktreeFolder, type RemovalPort } from './remove';

const FOLDER = 'work';
const RENAMED = 'work.closing';
const EMPTY: WorktreeContents = { changed: [], remove: [], copy: [], ask: [], seen: 'none' };
const NEW_FILE: WorktreeContents = {
  ...EMPTY,
  ask: [{ path: 'new.md', kind: 'untracked' }],
  seen: 'one',
};

type Step = 'rename' | 'inspect' | 'preserve' | 'settle' | 'deleteTree';

/** A disk with one worktree folder; `fail` throws once before the step takes effect. */
function disk(at: string = FOLDER) {
  const state = {
    at: at as string | undefined,
    settled: false,
    copied: false,
    contents: () => EMPTY as WorktreeContents | undefined,
    quiet: true,
    current: true,
    worktree: true,
    log: [] as string[],
    failures: new Map<Step, Error>(),
    renamed: (): void => undefined,
    /** Another program writes a kept file during a copy. */
    writes: 0,
  };
  const step = (name: Step, detail = '') => {
    state.log.push(name + detail);
    const failure = state.failures.get(name);
    if (failure !== undefined) {
      state.failures.delete(name);

      throw failure;
    }
  };

  const run = <T>(action: () => T) => Promise.resolve().then(action);
  const port: RemovalPort = {
    exists: (folder) => run(() => state.at === folder),
    rename: (from, to) =>
      run(() => {
        step('rename', ':' + to);
        expect(state.at).toBe(from);
        state.at = to;
        state.renamed();
      }),
    deleteTree: (folder) =>
      run(() => {
        step('deleteTree');
        expect([folder, state.settled, state.copied]).toEqual([RENAMED, true, true]);
        state.at = undefined;
      }),
    isWorktree: () => run(() => state.worktree),
    inspect: () =>
      run(() => {
        step('inspect');

        return state.contents();
      }),
    isQuiet: () => run(() => state.quiet),
    preserve: () =>
      run(() => {
        step('preserve');
        const known = state.copied && state.writes === 0;
        state.copied = true;
        state.writes = Math.max(0, state.writes - 1);

        return known;
      }),
    settle: () =>
      run(() => {
        step('settle');
        state.settled = true;
      }),
    isCurrent: () => run(() => state.current),
  };
  const remove = () =>
    removeWorktreeFolder(
      { folder: FOLDER, renamed: RENAMED, files: undefined, settled: state.settled },
      port,
    );

  return { state, port, remove };
}

const errno = (code: string) => Object.assign(new Error(code), { code });

describe('removing the folder of a closed worktree', () => {
  it('inspects it again after the rename, and copies before it deletes', async () => {
    const { state, remove } = disk();

    expect(await remove()).toBeUndefined();
    expect(state.at).toBeUndefined();
    expect(state.log).toEqual([
      'inspect',
      'rename:' + RENAMED,
      'inspect',
      'preserve',
      'inspect',
      'preserve',
      'settle',
      'deleteTree',
    ]);
  });

  it('puts the folder back while a program still writes to it, and finishes later', async () => {
    const { state, remove } = disk();
    state.writes = 2;

    expect(await remove()).toEqual({ reason: 'files-in-use' });
    expect(state).toMatchObject({ at: FOLDER, settled: false });
    expect(await remove()).toBeUndefined();
  });

  it.each(['EPERM', 'EBUSY', 'EACCES'])(
    'leaves the folder as it is while a program holds a file (%s)',
    async (code) => {
      const { state, remove } = disk();
      state.failures.set('rename', errno(code));

      expect(await remove()).toEqual({ reason: 'files-in-use' });
      expect(state).toMatchObject({ at: FOLDER, settled: false });
      expect(await remove()).toBeUndefined();
    },
  );

  it.each(['inspect', 'preserve', 'settle'] as const)(
    'puts the folder back when "%s" fails after the rename, and finishes later',
    async (step) => {
      const { state, remove } = disk();
      state.renamed = () => {
        state.failures.set(step, errno('EIO'));
        state.renamed = () => undefined;
      };

      await expect(remove()).rejects.toThrow('EIO');
      expect(state.at).toBe(FOLDER);
      expect(await remove()).toBeUndefined();
      expect(state.at).toBeUndefined();
    },
  );

  it('continues with a folder an ended process left renamed', async () => {
    const { state, remove } = disk(RENAMED);

    expect(await remove()).toBeUndefined();
    expect(state.log).toEqual([
      'inspect',
      'preserve',
      'inspect',
      'preserve',
      'settle',
      'deleteTree',
    ]);
  });

  it('only finishes the deletion once it was settled', async () => {
    const { state, remove } = disk();
    state.failures.set('deleteTree', errno('EBUSY'));
    expect(await remove()).toEqual({ reason: 'files-in-use' });
    expect(state).toMatchObject({ at: RENAMED, settled: true });

    state.log.length = 0;
    expect(await remove()).toBeUndefined();
    expect(state.log).toEqual(['deleteTree']);
    // Nothing is left to do for a further call.
    expect(await remove()).toBeUndefined();
  });

  it('puts the folder back when a file appeared before the rename', async () => {
    const { state, remove } = disk();
    state.contents = () => (state.at === RENAMED ? NEW_FILE : EMPTY);

    expect(await remove()).toEqual({ reason: 'files-need-decision', contents: NEW_FILE });
    expect(state).toMatchObject({ at: FOLDER, copied: false });
  });

  it.each<[string, (state: ReturnType<typeof disk>['state']) => void, string]>([
    ['another worktree', (state) => (state.worktree = false), 'worktree-changed'],
    ['another branch or commit', (state) => (state.contents = () => undefined), 'worktree-changed'],
    [
      'a changed tracked file',
      (state) => (state.contents = () => ({ ...EMPTY, changed: ['a.ts'] })),
      'worktree-changed',
    ],
    ['an agent at work', (state) => (state.quiet = false), 'files-in-use'],
  ])('does not touch the folder with %s', async (_name, arrange, reason) => {
    const { state, remove } = disk();
    arrange(state);

    expect(await remove()).toEqual({ reason });
    expect(state.log).not.toContain('rename:' + RENAMED);
  });

  it('does not put the folder back from under another call that settled it', async () => {
    const { state, remove } = disk(RENAMED);
    state.current = false;
    state.failures.set('settle', new Error('Another call removes the worktree.'));

    await expect(remove()).rejects.toThrow('Another call');
    expect(state.at).toBe(RENAMED);
  });
});

describe('leaving the worktree', () => {
  const restore = (port: RemovalPort, settled: boolean) =>
    restoreWorktreeFolder({ folder: FOLDER, renamed: RENAMED, settled }, port);

  it('puts a renamed folder back, but not one that may be partly deleted', async () => {
    const renamed = disk(RENAMED);
    expect(await restore(renamed.port, false)).toBeUndefined();
    expect(renamed.state.at).toBe(FOLDER);

    const settled = disk(RENAMED);
    expect(await restore(settled.port, true)).toBeUndefined();
    expect(settled.state.at).toBe(RENAMED);
  });
});
