import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  readMergedChanges,
  treeOfUpdate,
  type MergedChange,
  type MergedUpdate,
} from '../../src/specs/branch-update/merged-changes';
import { executeGit } from '../../src/git/process';
import { git } from '../support/git-project';

vi.mock('../../src/git/process', async (original) => {
  const actual = await original<typeof import('../../src/git/process')>();

  return { ...actual, executeGit: vi.fn(actual.executeGit) };
});

/**
 * What becomes of merged work (ADR 0048), on plain repositories of a few one-line files: `main`, a
 * branch `work`, and the merges a host makes.
 */

const cleanup: string[] = [];
afterEach(async () => {
  for (const root of cleanup.splice(0)) {
    await rm(root, { recursive: true, force: true, maxRetries: 6, retryDelay: 250 });
  }
});

/** Lines far enough from each other to be hunks of their own. */
const text = (changes: Record<number, string> = {}) =>
  Array.from({ length: 21 }, (_, line) => `${changes[line] ?? `line ${String(line)}`}\n`).join('');

type Files = Record<string, string | null>;

async function repository(files: Files = {}) {
  const root = await mkdtemp(join(tmpdir(), 'nevo-merged-'));
  cleanup.push(root);
  git(root, 'init', '-q', '-b', 'main');
  git(root, 'config', 'user.name', 'Owner');
  git(root, 'config', 'user.email', 'owner@example.invalid');
  git(root, 'config', 'core.autocrlf', 'false');
  git(root, 'config', 'maintenance.auto', 'false');
  git(root, 'config', 'gc.auto', '0');
  let clock = 1_800_000_000;
  let current = 'main';

  const on = (branch: string) => {
    if (current !== branch) {
      git(root, 'checkout', '-q', branch);
      current = branch;
    }
  };

  /** Commits `changes` on `branch`; `null` deletes a file. */
  const commit = async (branch: string, changes: Files) => {
    on(branch);
    for (const [path, content] of Object.entries(changes)) {
      if (content === null) {
        git(root, 'rm', '-q', '--', path);
      } else {
        await mkdir(dirname(join(root, path)), { recursive: true });
        await writeFile(join(root, path), content);
      }
    }

    git(root, 'add', '-A');

    return seal('change');
  };

  /** Each commit a minute after the last, so that no two are written at the same time. */
  const seal = (message: string) => {
    clock += 60;
    git(root, 'commit', '-q', '--allow-empty', `--date=${String(clock)} +0000`, '-m', message);

    return git(root, 'rev-parse', 'HEAD');
  };

  let number = 0;
  /** Merges `work` as the host would. */
  const merge = (method: 'squash' | 'merge' | 'rebase'): MergedChange => {
    const headCommit = git(root, 'rev-parse', 'work');
    if (method === 'rebase') {
      git(root, 'checkout', '-q', '--detach', 'work');
      git(root, 'rebase', '-q', 'main');
      const rebased = git(root, 'rev-parse', 'HEAD');
      git(root, 'checkout', '-q', 'main');
      git(root, 'merge', '-q', '--ff-only', rebased);
      current = 'main';
    } else {
      on('main');
      git(root, 'merge', '-q', method === 'squash' ? '--squash' : '--no-ff', '--no-commit', 'work');
      seal(`a ${method}`);
    }

    number += 1;

    return {
      reference: `#${String(number)}`,
      headCommit,
      mergeCommit: git(root, 'rev-parse', 'main'),
      base: 'main',
    };
  };

  const revert = (commitish: string, ...options: readonly string[]) => {
    on('main');
    git(root, 'revert', '--no-edit', ...options, commitish);

    return git(root, 'rev-parse', 'HEAD');
  };

  const read = (...merged: readonly MergedChange[]) =>
    readMergedChanges(root, {
      head: git(root, 'rev-parse', 'work'),
      integration: { branch: 'main', commit: git(root, 'rev-parse', 'main') },
      merged,
      isRecord: (path) => path.startsWith('specs/active/one/'),
    });

  /** The files of `work` after `update`, as Git merges it: `path` with its content or `undefined`. */
  const merged = async (update: MergedUpdate, ...paths: readonly string[]) => {
    const parents = ['main', ...(update.contained ? [update.contained] : [])];
    const side = git(
      root,
      'commit-tree',
      await treeOfUpdate(root, update),
      ...parents.flatMap((parent) => ['-p', git(root, 'rev-parse', parent)]),
      '-m',
      'side',
    );
    on('work');
    git(root, 'merge', '-q', '--no-edit', side);
    const files = git(root, 'ls-files').split('\n');

    return paths.map((path) => (files.includes(path) ? content('HEAD', path) : undefined));
  };

  /** Every file here ends with one line break, which the helper cuts. */
  const content = (commitish: string, path: string) =>
    git(root, 'show', `${commitish}:${path}`) + '\n';

  await commit('main', { 'a.txt': text(), 'other.txt': 'other\n', ...files });
  git(root, 'branch', 'work');

  return { root, commit, content, merge, revert, read, merged };
}

/** The branch changes two places of `a.txt` and adds `new.txt`. */
const WORK = { 'a.txt': text({ 3: 'work', 15: 'work too' }), 'new.txt': 'one\ntwo\nthree\n' };

describe('merged work the integration branch still has is not asked about', () => {
  it('after a squash, with new commits on both sides', { timeout: 60_000 }, async () => {
    const f = await repository();
    await f.commit('work', WORK);
    const change = f.merge('squash');
    await f.commit('main', { 'other.txt': 'main\n' });
    const later = text({ 3: 'later work', 15: 'work too' });
    await f.commit('work', { 'a.txt': later });

    const found = (await f.read(change))!;
    expect(found).toMatchObject({
      changes: [{ reference: '#1' }],
      foreignRecords: [],
      update: { base: change.headCommit, contained: change.headCommit, incoming: ['other.txt'] },
    });
    expect(found).not.toHaveProperty('takenBack');
    // Without the merged change request Git reports a conflict with the branch's own work.
    expect(() => git(f.root, 'merge-tree', '--write-tree', 'work', 'main')).toThrow();
    expect(await f.merged(found.update, 'a.txt', 'other.txt')).toEqual([later, 'main\n']);
  });

  it.each<[string, Files, Files]>([
    ['the same file before the merge', { 'a.txt': text({ 9: 'main' }) }, {}],
    ['another line after it', {}, { 'a.txt': text({ 3: 'work', 9: 'main', 15: 'work too' }) }],
    ['the same line after it', {}, { 'a.txt': text({ 3: 'main', 15: 'work too' }) }],
    ['a file it added', {}, { 'new.txt': 'one\nmain\nthree\n' }],
  ])('when main changed %s', { timeout: 60_000 }, async (_, before, after) => {
    const f = await repository();
    await f.commit('work', WORK);
    if (Object.keys(before).length > 0) {
      await f.commit('main', before);
    }

    const change = f.merge('squash');
    if (Object.keys(after).length > 0) {
      await f.commit('main', after);
    }

    expect(await f.read(change)).not.toHaveProperty('takenBack');
  });

  it('when it was reverted and brought back', { timeout: 60_000 }, async () => {
    const f = await repository();
    await f.commit('work', WORK);
    const change = f.merge('squash');
    f.revert(f.revert('HEAD'));

    expect(await f.read(change)).not.toHaveProperty('takenBack');
  });

  it.each(['merge', 'rebase'] as const)('after a %s', { timeout: 60_000 }, async (method) => {
    const f = await repository();
    await f.commit('work', { 'a.txt': WORK['a.txt'] });
    await f.commit('work', { 'new.txt': WORK['new.txt'] });
    await f.commit('main', { 'other.txt': 'main\n' });
    const change = f.merge(method);

    const found = (await f.read(change))!;
    expect(found).not.toHaveProperty('takenBack');
    expect(found.update).toMatchObject({ incoming: ['other.txt'] });
    // Git itself knows what a merge commit brought.
    expect(found.update.contained).toBe(method === 'rebase' ? change.headCommit : undefined);
  });
});

describe('merged work the integration branch took back is asked about', () => {
  const lost = text({ 15: 'work too' });

  it.each<[string, (f: Awaited<ReturnType<typeof repository>>) => unknown, readonly string[]]>([
    ['reverted', (f) => f.revert('HEAD'), ['a.txt', 'new.txt']],
    [
      'reverted, then the file was changed elsewhere',
      async (f) => {
        f.revert('HEAD');
        await f.commit('main', { 'a.txt': text({ 9: 'main' }) });
      },
      ['a.txt', 'new.txt'],
    ],
    ['one of two places undone', (f) => f.commit('main', { 'a.txt': lost }), ['a.txt']],
    ['a file of it deleted', (f) => f.commit('main', { 'new.txt': null }), ['new.txt']],
  ])('%s', { timeout: 60_000 }, async (_, take, paths) => {
    const f = await repository();
    await f.commit('work', WORK);
    const change = f.merge('squash');
    await take(f);
    const own = { 'own.txt': 'own\n' };
    await f.commit('work', own);

    const found = (await f.read(change))!;
    expect(found.takenBack).toMatchObject({ references: ['#1'], paths });
    const { keep } = found.takenBack!;
    const work = git(f.root, 'rev-parse', 'work');
    const [kept, added] = await f.merged(keep!, 'a.txt', 'new.txt');
    expect(kept).toContain('work\n');
    expect(added).toBe(WORK['new.txt']);

    git(f.root, 'reset', '-q', '--hard', work);
    const main = (path: string) =>
      git(f.root, 'ls-tree', 'main', path) === '' ? undefined : f.content('main', path);
    expect(await f.merged(found.update, 'a.txt', 'new.txt', 'own.txt')).toEqual([
      main('a.txt'),
      main('new.txt'),
      'own\n',
    ]);
  });

  it('when main had changed the file before the merge', { timeout: 60_000 }, async () => {
    const f = await repository();
    await f.commit('work', WORK);
    await f.commit('main', { 'a.txt': text({ 9: 'main' }) });
    const change = f.merge('squash');
    f.revert('HEAD');

    const { takenBack, update } = (await f.read(change))!;
    expect(takenBack).toMatchObject({ paths: ['a.txt', 'new.txt'] });
    const work = git(f.root, 'rev-parse', 'work');
    expect(await f.merged(takenBack!.keep!, 'a.txt')).toEqual([
      text({ 3: 'work', 9: 'main', 15: 'work too' }),
    ]);
    git(f.root, 'reset', '-q', '--hard', work);
    expect(await f.merged(update, 'a.txt', 'new.txt')).toEqual([text({ 9: 'main' }), undefined]);
  });

  it('naming only the one of two that was reverted', { timeout: 60_000 }, async () => {
    const f = await repository();
    await f.commit('work', { 'a.txt': WORK['a.txt'] });
    const first = f.merge('squash');
    await f.commit('work', { 'new.txt': WORK['new.txt'] });
    // The branch did not learn of the first merge: the second brings only what is new.
    const second = f.merge('squash');
    f.revert(first.mergeCommit);

    // The host lists the newest first.
    const found = (await f.read(second, first))!;
    expect(found.changes.map(({ reference }) => reference)).toEqual(['#1', '#2']);
    expect(found.takenBack).toMatchObject({ references: ['#1'], paths: ['a.txt'] });
    expect(found.update.contained).toBe(second.headCommit);
    const work = git(f.root, 'rev-parse', 'work');
    expect(await f.merged(found.takenBack!.keep!, 'a.txt', 'new.txt')).toEqual([
      WORK['a.txt'],
      WORK['new.txt'],
    ]);
    git(f.root, 'reset', '-q', '--hard', work);
    expect(await f.merged(found.update, 'a.txt', 'new.txt')).toEqual([text(), WORK['new.txt']]);
  });

  it.each([
    ['last', 'HEAD', 'new.txt'],
    ['first', 'HEAD~1', 'a.txt'],
  ])('when the %s commit of a rebase was reverted', { timeout: 60_000 }, async (_, at, path) => {
    const f = await repository();
    await f.commit('work', { 'a.txt': WORK['a.txt'] });
    await f.commit('work', { 'new.txt': WORK['new.txt'] });
    await f.commit('main', { 'other.txt': 'main\n' });
    const change = f.merge('rebase');
    f.revert(at);

    const { takenBack, update } = (await f.read(change))!;
    expect(takenBack).toMatchObject({ paths: [path] });
    const work = git(f.root, 'rev-parse', 'work');
    expect(await f.merged(takenBack!.keep!, 'a.txt', 'new.txt')).toEqual(Object.values(WORK));
    git(f.root, 'reset', '-q', '--hard', work);
    expect(await f.merged(update, 'a.txt', 'new.txt')).toEqual(
      path === 'a.txt' ? [text(), WORK['new.txt']] : [WORK['a.txt'], undefined],
    );
  });

  it('when a merge commit was reverted', { timeout: 60_000 }, async () => {
    const f = await repository();
    await f.commit('work', WORK);
    await f.commit('main', { 'other.txt': 'main\n' });
    const change = f.merge('merge');
    f.revert('HEAD', '-m', '1');
    await f.commit('main', { 'a.txt': text({ 9: 'main' }) });

    const { takenBack, update } = (await f.read(change))!;
    expect(takenBack).toMatchObject({ paths: ['a.txt', 'new.txt'] });
    const work = git(f.root, 'rev-parse', 'work');
    // Git alone would remove the work without a word.
    expect(await f.merged(takenBack!.keep!, 'a.txt', 'new.txt', 'other.txt')).toEqual([
      text({ 3: 'work', 9: 'main', 15: 'work too' }),
      WORK['new.txt'],
      'main\n',
    ]);
    // It is a merge of `main`: the next one starts from here.
    expect(git(f.root, 'merge-base', 'work', 'main')).toBe(git(f.root, 'rev-parse', 'main'));
    git(f.root, 'reset', '-q', '--hard', work);
    expect(await f.merged(update, 'a.txt', 'new.txt')).toEqual([text({ 9: 'main' }), undefined]);
  });

  it(
    'and cannot stay when its place was changed after the revert of a merge commit',
    {
      timeout: 60_000,
    },
    async () => {
      const f = await repository();
      await f.commit('work', WORK);
      await f.commit('main', { 'other.txt': 'main\n' });
      const change = f.merge('merge');
      f.revert('HEAD', '-m', '1');
      await f.commit('main', { 'a.txt': text({ 3: 'main' }) });

      const { takenBack } = (await f.read(change))!;
      expect(takenBack).toBeDefined();
      expect(takenBack).not.toHaveProperty('keep');
    },
  );
});

describe('known limits', () => {
  it(
    'a new file moved on main is asked about, and keeping it leaves both',
    {
      timeout: 60_000,
    },
    async () => {
      const f = await repository();
      await f.commit('work', WORK);
      const change = f.merge('squash');
      await f.commit('main', { 'new.txt': null, 'moved.txt': WORK['new.txt'] });

      const { takenBack } = (await f.read(change))!;
      expect(takenBack!.paths).toContain('new.txt');
      expect(await f.merged(takenBack!.keep!, 'new.txt', 'moved.txt')).toEqual([
        WORK['new.txt'],
        WORK['new.txt'],
      ]);
    },
  );

  it.each<[string, Files]>([
    [
      'a place undone right beside another change',
      { 'a.txt': text({ 4: 'main', 15: 'work too' }) },
    ],
    ['a part of a new file removed', { 'new.txt': 'one\n' }],
  ])('%s is not asked about', { timeout: 60_000 }, async (_, after) => {
    const f = await repository();
    await f.commit('work', WORK);
    const change = f.merge('squash');
    await f.commit('main', after);

    expect(await f.read(change)).not.toHaveProperty('takenBack');
  });
});

describe("the Specification's own records", () => {
  const record = 'specs/active/one/state.json';

  it(
    'stay as the branch has them, whatever the merged version is',
    {
      timeout: 60_000,
    },
    async () => {
      const f = await repository();
      await f.commit('work', { ...WORK, [record]: '1\n' });
      const change = f.merge('squash');
      await f.commit('main', { 'a.txt': text({ 15: 'work too' }) });
      await f.commit('work', { [record]: '2\n' });
      const work = git(f.root, 'rev-parse', 'work');

      const { foreignRecords, takenBack } = (await f.read(change))!;
      expect(foreignRecords).toEqual([]);
      // Git alone has two versions of a file that was added on both sides.
      expect(takenBack!.keep).toMatchObject({ records: [record] });
      expect(await f.merged(takenBack!.keep!, record)).toEqual(['2\n']);

      git(f.root, 'reset', '-q', '--hard', work);
      f.revert('HEAD~1');
      const { update, ...reverted } = (await f.read(change))!;
      expect(reverted).toMatchObject({ foreignRecords: [], takenBack: { references: ['#1'] } });
      expect(reverted.takenBack!.paths).not.toContain(record);
      expect(await f.merged(update, record, 'new.txt')).toEqual(['2\n', undefined]);
    },
  );

  it('are foreign in a version the branch never had', { timeout: 60_000 }, async () => {
    const f = await repository();
    await f.commit('work', { ...WORK, [record]: '1\n' });
    const change = f.merge('squash');
    await f.commit('main', { [record]: 'main\n' });

    expect((await f.read(change))!.foreignRecords).toEqual([record]);
  });
});

describe('a merged change request does not concern the update', () => {
  it(
    'when it is not of this branch, not in main, in it already, or into another branch',
    {
      timeout: 60_000,
    },
    async () => {
      const f = await repository();
      await f.commit('work', WORK);
      const change = f.merge('squash');
      const main = git(f.root, 'rev-parse', 'main');

      expect(await f.read({ ...change, base: 'release/1.4' })).toBeUndefined();
      expect(await f.read({ ...change, headCommit: main })).toBeUndefined();
      expect(await f.read({ ...change, headCommit: 'f'.repeat(40) })).toBeUndefined();
      expect(await f.read({ ...change, mergeCommit: change.headCommit })).toBeUndefined();
      expect(await f.read({ ...change, mergeCommit: '--all' })).toBeUndefined();
      expect(await f.read()).toBeUndefined();

      git(f.root, 'checkout', '-q', 'work');
      git(f.root, 'merge', '-q', '--no-edit', '-X', 'ours', 'main');
      expect(await f.read(change)).toBeUndefined();
    },
  );

  it('when this Git cannot say what became of its work', { timeout: 60_000 }, async () => {
    const f = await repository();
    await f.commit('work', WORK);
    const change = f.merge('squash');
    const { executeGit: real } =
      await vi.importActual<typeof import('../../src/git/process')>('../../src/git/process');
    vi.mocked(executeGit).mockImplementation((root, args, options) =>
      args.includes('merge-tree')
        ? Promise.resolve({ exitCode: 129, stdout: '', stderr: 'error: unknown switch `X' })
        : real(root, args, options),
    );
    try {
      expect(await f.read(change)).toBeUndefined();
    } finally {
      vi.mocked(executeGit).mockImplementation(real);
    }
  });
});
