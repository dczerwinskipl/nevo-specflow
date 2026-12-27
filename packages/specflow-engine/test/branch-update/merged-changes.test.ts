import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  readMergedChanges,
  readUpstream,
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

  it.each<[string, Files, Files, readonly string[]]>([
    ['the same file before the merge', { 'a.txt': text({ 9: 'main' }) }, {}, []],
    ['another line after it', {}, { 'a.txt': text({ 3: 'work', 9: 'main', 15: 'work too' }) }, []],
    // Its line is gone, but main wrote another one there: named and not asked about.
    ['the same line after it', {}, { 'a.txt': text({ 3: 'main', 15: 'work too' }) }, ['a.txt']],
    ['a file it added', {}, { 'new.txt': 'one\nmain\nthree\n' }, ['new.txt']],
  ])('when main changed %s', { timeout: 60_000 }, async (_, before, after, rewritten) => {
    const f = await repository();
    await f.commit('work', WORK);
    if (Object.keys(before).length > 0) {
      await f.commit('main', before);
    }

    const change = f.merge('squash');
    if (Object.keys(after).length > 0) {
      await f.commit('main', after);
    }

    const found = (await f.read(change))!;
    expect(found).not.toHaveProperty('takenBack');
    expect(found.rewritten).toEqual(rewritten);
  });

  it('when it was reverted and brought back', { timeout: 60_000 }, async () => {
    const f = await repository();
    await f.commit('work', WORK);
    const change = f.merge('squash');
    f.revert(f.revert('HEAD'));

    expect(await f.read(change)).not.toHaveProperty('takenBack');
  });

  it.each(['squash', 'merge', 'rebase'] as const)(
    'when the branch itself took it back in a second %s',
    { timeout: 60_000 },
    async (method) => {
      const f = await repository();
      await f.commit('work', { ...WORK, 'other.txt': 'work\n' });
      const first = f.merge(method);
      await f.commit('main', { 'main.txt': 'main\n' });
      await f.commit('work', { 'a.txt': text({ 3: 'work' }), 'new.txt': null });
      git(f.root, 'checkout', '-q', 'main');
      git(f.root, 'checkout', 'work', '--', 'a.txt');
      git(f.root, 'rm', '-q', 'new.txt');
      if (method === 'merge') {
        // What `git merge` would leave to commit.
        await writeFile(join(f.root, '.git/MERGE_HEAD'), git(f.root, 'rev-parse', 'work') + '\n');
      }

      git(f.root, 'commit', '-q', '-m', 'the second');
      const second = {
        ...first,
        reference: '#2',
        headCommit: git(f.root, 'rev-parse', 'work'),
        mergeCommit: git(f.root, 'rev-parse', 'main'),
      };

      const found = (await f.read(second, first))!;
      expect(found).not.toHaveProperty('takenBack');
      expect(await f.merged(found.update, 'a.txt', 'new.txt', 'main.txt')).toEqual([
        text({ 3: 'work' }),
        undefined,
        'main\n',
      ]);
    },
  );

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

  /** Adds a line of its own below line 9 and a file with three functions. */
  const ADDED = {
    'a.txt': text({ 9: 'line 9\nwork' }),
    'new.txt': 'a() {}\nb() {}\nc() {}\n',
  };
  const PLACES = { 'a.txt': text({ 3: 'work 3', 5: 'work 5', 7: 'work 7' }) };

  it.each<
    [string, Files, (f: Awaited<ReturnType<typeof repository>>) => unknown, readonly string[]]
  >([
    [
      'reverted, then another line written at the same place',
      ADDED,
      async (f) => {
        f.revert('HEAD');
        await f.commit('main', { 'a.txt': text({ 9: 'line 9\nmain' }) });
      },
      ['a.txt', 'new.txt'],
    ],
    [
      'a file deleted, then another one written under its name',
      ADDED,
      async (f) => {
        await f.commit('main', { 'new.txt': null });
        await f.commit('main', { 'new.txt': 'main\n' });
      },
      ['new.txt'],
    ],
    [
      'one function of a new file removed',
      ADDED,
      (f) => f.commit('main', { 'new.txt': 'a() {}\nc() {}\n' }),
      ['new.txt'],
    ],
    [
      'one function removed, then another written there',
      ADDED,
      async (f) => {
        await f.commit('main', { 'new.txt': 'a() {}\nc() {}\n' });
        await f.commit('main', { 'new.txt': 'a() {}\nmain() {}\nc() {}\n' });
      },
      ['new.txt'],
    ],
    [
      'one place undone and the line beside it changed',
      PLACES,
      (f) => f.commit('main', { 'a.txt': text({ 3: 'work 3', 6: 'main', 7: 'work 7' }) }),
      ['a.txt'],
    ],
    [
      'a line it removed brought back beside another change',
      { 'a.txt': text().replace('line 5\n', '') },
      (f) => f.commit('main', { 'a.txt': text({ 6: 'main' }) }),
      ['a.txt'],
    ],
  ])('%s', { timeout: 60_000 }, async (_, work, take, paths) => {
    const f = await repository();
    await f.commit('work', work);
    const change = f.merge('squash');
    await take(f);

    expect((await f.read(change))!.takenBack).toMatchObject({ references: ['#1'], paths });
  });

  it('between two merges', { timeout: 60_000 }, async () => {
    const f = await repository();
    await f.commit('work', ADDED);
    const first = f.merge('squash');
    await f.commit('main', { 'new.txt': 'a() {}\nmain() {}\nc() {}\n' });
    await f.commit('main', { 'new.txt': 'a() {}\nc() {}\n' });
    await f.commit('main', { 'new.txt': 'a() {}\nmain() {}\nc() {}\n' });
    await f.commit('work', { 'own.txt': 'own\n' });
    git(f.root, 'checkout', '-q', 'main');
    git(f.root, 'checkout', 'work', '--', 'own.txt');
    git(f.root, 'commit', '-q', '-m', 'a squash');
    const second = {
      ...first,
      reference: '#2',
      headCommit: git(f.root, 'rev-parse', 'work'),
      mergeCommit: git(f.root, 'rev-parse', 'main'),
    };

    expect((await f.read(second, first))!.takenBack).toMatchObject({
      references: ['#1'],
      paths: ['new.txt'],
    });
  });

  it.each(['merge', 'squash'] as const)(
    'when the host had a last commit the branch does not have, after a %s',
    { timeout: 60_000 },
    async (method) => {
      const f = await repository();
      const local = await f.commit('work', WORK);
      await f.commit('work', { 'host.txt': 'host\n' });
      const change = f.merge(method);
      git(f.root, 'branch', '-f', 'work', local);

      // As long as main has the work, the update brings the commit of the host.
      const intact = (await f.read(change))!;
      expect(intact).not.toHaveProperty('takenBack');
      expect(await f.merged(intact.update, 'a.txt', 'host.txt')).toEqual([WORK['a.txt'], 'host\n']);
      git(f.root, 'reset', '-q', '--hard', local);

      f.revert('HEAD', ...(method === 'merge' ? ['-m', '1'] : []));
      const { takenBack } = (await f.read(change))!;
      expect(takenBack).toMatchObject({ paths: ['a.txt', 'host.txt', 'new.txt'] });
      expect(await f.merged(takenBack!.keep!, 'a.txt', 'new.txt', 'host.txt')).toEqual([
        ...Object.values(WORK),
        'host\n',
      ]);
    },
  );

  it.each(['merge', 'squash'] as const)(
    'when the host and the branch were updated from the same main, after a %s',
    { timeout: 60_000 },
    async (method) => {
      const f = await repository();
      const pushed = await f.commit('work', WORK);
      // Of two best common ancestors Git names the newer one first.
      vi.stubEnv('GIT_COMMITTER_DATE', '2090-01-01T00:00:00Z');
      await f.commit('main', { 'other.txt': 'main\n' });
      vi.unstubAllEnvs();
      const update = (message: string) => {
        git(f.root, 'checkout', '-q', 'work');
        git(f.root, 'merge', '-q', '--no-ff', '-m', message, 'main');

        return git(f.root, 'rev-parse', 'HEAD');
      };

      const local = update('updated here');
      git(f.root, 'reset', '-q', '--hard', pushed);
      const atHost = update('updated on the host');
      git(f.root, 'checkout', '-q', 'main');
      git(
        f.root,
        'merge',
        '-q',
        method === 'squash' ? '--squash' : '--no-ff',
        '--no-commit',
        atHost,
      );
      git(f.root, 'commit', '-q', '-m', `a ${method}`);
      const change = {
        reference: '#1',
        headCommit: atHost,
        mergeCommit: git(f.root, 'rev-parse', 'HEAD'),
        base: 'main',
      };
      git(f.root, 'branch', '-f', 'work', local);
      expect(git(f.root, 'merge-base', '--all', local, atHost).split('\n')).toEqual([
        expect.not.stringMatching(pushed),
        pushed,
      ]);

      const intact = (await f.read(change))!;
      expect(intact.changes).toMatchObject([{ headCommit: pushed }]);
      expect(intact).not.toHaveProperty('takenBack');
      const kept = [WORK['a.txt'], WORK['new.txt'], 'main\n'];
      expect(await f.merged(intact.update, 'a.txt', 'new.txt', 'other.txt')).toEqual(kept);
      git(f.root, 'reset', '-q', '--hard', local);

      f.revert('HEAD', ...(method === 'merge' ? ['-m', '1'] : []));
      const { takenBack } = (await f.read(change))!;
      expect(takenBack).toMatchObject({ references: ['#1'], paths: ['a.txt', 'new.txt'] });
      expect(await f.merged(takenBack!.keep!, 'a.txt', 'new.txt', 'other.txt')).toEqual(kept);
    },
  );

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
    'and stays beside what main wrote over, after a merge commit',
    {
      timeout: 60_000,
    },
    async () => {
      const f = await repository();
      await f.commit('work', WORK);
      const change = f.merge('merge');
      const after = { 'a.txt': text({ 3: 'main', 15: 'work too' }), 'new.txt': null };
      await f.commit('main', after);

      const found = (await f.read(change))!;
      expect(found.rewritten).toEqual(['a.txt']);
      expect(found.takenBack).toMatchObject({ paths: ['new.txt'] });
      expect(await f.merged(found.takenBack!.keep!, 'a.txt', 'new.txt')).toEqual([
        after['a.txt'],
        WORK['new.txt'],
      ]);
    },
  );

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

/** The host merged a commit that was added there, and this checkout never got it. */
describe('a last commit of the host that changes the work of the branch', () => {
  const WRITTEN = { 'a.txt': text({ 9: 'line 9\nwork one\nwork two' }), 'new.txt': 'new\n' };
  const HOST = {
    'removes one line': { 9: 'line 9\nwork two' },
    'removes both lines': {},
    'edits a line': { 9: 'line 9\nwork one, better\nwork two' },
  };
  const METHODS = ['squash', 'rebase', 'merge'] as const;

  /** The branch has WRITTEN and a new line 19, `main` the merge with the host's commit. */
  const setUp = async (method: (typeof METHODS)[number], host: Record<number, string>) => {
    const f = await repository();
    const shared = await f.commit('work', WRITTEN);
    await f.commit('work', { 'a.txt': text(host) });
    await f.commit('main', { 'other.txt': 'main\n' });
    const change = f.merge(method);
    git(f.root, 'branch', '-f', 'work', shared);
    const own = { 19: 'own' };
    await f.commit('work', { 'a.txt': WRITTEN['a.txt'].replace('line 19', 'own') });

    return { f, change, own, shared };
  };

  it.each(
    Object.entries(HOST).flatMap(([name, host]) =>
      METHODS.map((method) => [name, method, host] as const),
    ),
  )('is not work taken back: %s, %s', { timeout: 60_000 }, async (_, method, host) => {
    const { f, change, own, shared } = await setUp(method, host);

    const found = (await f.read(change))!;
    expect(found).not.toHaveProperty('takenBack');
    expect(found.rewritten).toEqual([]);
    expect(found.changes).toMatchObject([{ headCommit: shared }]);
    expect(await f.merged(found.update, 'a.txt')).toEqual([text({ ...host, ...own })]);
    expect(git(f.root, 'diff', '--name-only', 'main', 'work')).toBe('a.txt');
  });

  it.each(METHODS)(
    'is a part of the work that main took back after a %s',
    { timeout: 60_000 },
    async (method) => {
      const host = HOST['edits a line'];
      const { f, change, own } = await setUp(method, host);
      await f.commit('main', { 'a.txt': text() });
      const work = git(f.root, 'rev-parse', 'work');

      const { takenBack, update } = (await f.read(change))!;
      expect(takenBack).toMatchObject({ references: ['#1'], paths: ['a.txt'] });
      expect(await f.merged(takenBack!.keep!, 'a.txt')).toEqual([text({ ...host, ...own })]);
      git(f.root, 'reset', '-q', '--hard', work);
      expect(await f.merged(update, 'a.txt')).toEqual([text(own)]);
    },
  );

  it('cannot stay when main wrote at its place since', { timeout: 60_000 }, async () => {
    const { f, change } = await setUp('squash', HOST['removes one line']);
    f.revert('HEAD');
    await f.commit('main', { 'a.txt': text({ 9: 'line 9\nmain' }) });

    const { takenBack } = (await f.read(change))!;
    expect(takenBack).toMatchObject({ paths: ['a.txt', 'new.txt'] });
    // Git alone would bring back the line that the host's commit removed.
    expect(takenBack).not.toHaveProperty('keep');
  });

  it('belongs to the second of two merges, too', { timeout: 60_000 }, async () => {
    const f = await repository();
    const shared = await f.commit('work', WRITTEN);
    await f.commit('work', { 'a.txt': text(HOST['removes one line']) });
    const first = f.merge('squash');
    await f.commit('work', { 'a.txt': text() });
    git(f.root, 'checkout', '-q', 'main');
    git(f.root, 'checkout', 'work', '--', 'a.txt');
    git(f.root, 'commit', '-q', '-m', 'the second');
    const second = {
      ...first,
      reference: '#2',
      headCommit: git(f.root, 'rev-parse', 'work'),
      mergeCommit: git(f.root, 'rev-parse', 'main'),
    };
    git(f.root, 'branch', '-f', 'work', shared);

    // The branch has the same last commit of both, so only the merges tell their order.
    const found = (await f.read(second, first))!;
    expect(found.changes.map(({ reference }) => reference)).toEqual(['#1', '#2']);
    expect(found).not.toHaveProperty('takenBack');
    expect(found.rewritten).toEqual([]);
    expect(await f.merged(found.update, 'a.txt', 'new.txt')).toEqual([text(), 'new\n']);
  });
});

/** Its commits were replaced after the host had got them: no commit of the work is on both sides. */
describe('a branch that was rebased since', () => {
  const record = 'specs/active/one/state.json';

  /** The host merges `work`, which here stands on the newer `main` under other commits. */
  const setUp = async (
    method: 'squash' | 'rebase' | 'merge',
    commits: readonly Files[] = [
      { 'a.txt': WORK['a.txt'], [record]: '1\n' },
      { 'new.txt': WORK['new.txt'], [record]: '2\n' },
    ],
  ) => {
    const f = await repository();
    for (const files of commits) {
      await f.commit('work', files);
    }

    await f.commit('main', { 'other.txt': 'main\n' });
    git(f.root, 'checkout', '-q', '-b', 'rebased', 'work');
    // In the same second the host's rebase would write the same commits.
    vi.stubEnv('GIT_COMMITTER_DATE', '2020-01-01T00:00:00Z');
    git(f.root, 'rebase', '-q', 'main');
    vi.unstubAllEnvs();
    git(f.root, 'checkout', '-q', 'main');
    const change = f.merge(method);
    git(f.root, 'checkout', '-q', '-B', 'work', 'rebased');

    return { f, change, rebased: git(f.root, 'rev-parse', 'rebased') };
  };

  it.each(['squash', 'rebase', 'merge'] as const)(
    'has the merged work in the commit with exactly its files, after a %s',
    { timeout: 60_000 },
    async (method) => {
      const { f, change, rebased } = await setUp(method);
      const later = text({ 3: 'later work', 15: 'work too' });
      await f.commit('work', { 'a.txt': later, [record]: '3\n' });
      const work = git(f.root, 'rev-parse', 'work');
      await f.commit('main', { 'main.txt': 'main\n' });

      const found = (await f.read(change))!;
      expect(found).toMatchObject({
        changes: [{ reference: '#1', headCommit: rebased }],
        foreignRecords: [],
        update: { base: rebased, contained: rebased, incoming: ['main.txt'] },
      });
      expect(found).not.toHaveProperty('takenBack');
      expect(await f.merged(found.update, 'a.txt', 'main.txt', record)).toEqual([
        later,
        'main\n',
        '3\n',
      ]);
      git(f.root, 'reset', '-q', '--hard', work);

      // What main took back is asked about, as without the rebase.
      f.revert(change.mergeCommit, ...(method === 'merge' ? ['-m', '1'] : []));
      const { takenBack } = (await f.read(change))!;
      expect(takenBack!.paths).toContain('new.txt');
      expect(await f.merged(takenBack!.keep!, 'a.txt', 'new.txt')).toEqual([
        later,
        WORK['new.txt'],
      ]);
    },
  );

  it.each(['renamed', 'deleted'])(
    'has merged work that only added files, all of them %s since',
    { timeout: 60_000 },
    async (fate) => {
      const { f, change, rebased } = await setUp('squash', [{ 'new.txt': WORK['new.txt'] }]);
      const moved = fate === 'renamed' ? WORK['new.txt'] : undefined;
      await f.commit('work', { 'new.txt': null, ...(moved ? { 'moved.txt': moved } : {}) });

      const found = (await f.read(change))!;
      expect(found.changes).toMatchObject([{ headCommit: rebased }]);
      expect(await f.merged(found.update, 'new.txt', 'moved.txt')).toEqual([undefined, moved]);
    },
  );

  it('is not known when new work is in those commits', { timeout: 60_000 }, async () => {
    const { f, change } = await setUp('squash');
    // The new commit stands before the merged ones, which were joined.
    git(f.root, 'reset', '-q', '--hard', 'main~1');
    await f.commit('work', { 'own.txt': 'own\n' });
    await f.commit('work', { ...WORK, [record]: '2\n' });

    const found = (await f.read(change))!;
    expect(found).toMatchObject({ changes: [], foreignRecords: [] });
    // Taken for the merged work, the new file would be removed as one that main does not have.
    expect(await f.merged(found.update, 'a.txt', 'own.txt', record)).toEqual([
      WORK['a.txt'],
      'own\n',
      '2\n',
    ]);
  });

  it(
    'says that one of two is not known, also when main reverted it',
    { timeout: 60_000 },
    async () => {
      const f = await repository();
      await f.commit('work', { 'a.txt': WORK['a.txt'] });
      const first = f.merge('squash');
      await f.commit('work', { 'b.txt': 'b\n' });
      const second = f.merge('squash');
      // Both commits are replaced, the second one together with new work.
      git(f.root, 'checkout', '-q', '-B', 'work', 'main~2');
      const lastKnown = await f.commit('work', { 'a.txt': WORK['a.txt'] });
      await f.commit('work', { 'b.txt': 'b\nown\n' });

      const known = { changes: [{ reference: '#1', headCommit: lastKnown }], unsure: true };
      expect(await f.read(first, second)).toMatchObject(known);
      f.revert('main');
      expect(await f.read(first, second)).toMatchObject(known);
      expect(await f.read(first)).toMatchObject({ unsure: false });

      // One commit with both is the second one, which has the first in it.
      git(f.root, 'checkout', '-q', '-B', 'work', 'main~3');
      const joined = await f.commit('work', { 'a.txt': WORK['a.txt'], 'b.txt': 'b\n' });
      expect(await f.read(first, second)).toMatchObject({
        changes: [{ reference: '#2', headCommit: joined }],
        unsure: false,
      });
    },
  );

  it(
    'does not know the first of two that the second one only had through main',
    { timeout: 60_000 },
    async () => {
      const f = await repository();
      await f.commit('work', { 'a.txt': WORK['a.txt'] });
      const first = f.merge('squash');
      git(f.root, 'checkout', '-q', 'work');
      git(f.root, 'merge', '-q', '--no-edit', 'main');
      git(f.root, 'checkout', '-q', 'main');
      await f.commit('work', { 'b.txt': 'b\n' });
      const second = f.merge('squash');
      git(f.root, 'checkout', '-q', '-B', 'work', 'main~2');
      await f.commit('work', { 'b.txt': 'b\n' });
      await f.commit('work', { 'a.txt': text({ 3: 'work', 15: 'changed' }) });
      f.revert(first.mergeCommit);

      expect(await f.read(first, second)).toMatchObject({
        changes: [{ reference: '#2' }],
        unsure: true,
      });
    },
  );

  it('knows by its log which records are its own', { timeout: 60_000 }, async () => {
    const { f, change } = await setUp('squash');
    const joined = async () => {
      git(f.root, 'checkout', '-q', 'work');
      git(f.root, 'reset', '-q', '--hard', 'main~1');

      return f.commit('work', { 'a.txt': text({ 3: 'joined' }), [record]: '3\n' });
    };

    // No commit has the merged version any more; the log of the branch still knows it was here.
    git(f.root, 'checkout', '-q', '-B', 'work', change.headCommit);
    const work = await joined();
    expect(await f.read(change)).toMatchObject({ changes: [], foreignRecords: [] });

    // Without the log, as in another clone.
    git(f.root, 'checkout', '-q', '--detach');
    git(f.root, 'branch', '-q', '-D', 'work');
    git(f.root, 'checkout', '-q', '-b', 'work', work);
    expect(await f.read(change)).toMatchObject({ changes: [], foreignRecords: [record] });
  });

  it('blocks on a record that main changed itself', { timeout: 60_000 }, async () => {
    const { f, change } = await setUp('squash');
    git(f.root, 'checkout', '-q', 'main');
    await writeFile(join(f.root, record), 'main\n');
    git(f.root, 'commit', '-qam', 'theirs');
    git(f.root, 'checkout', '-q', 'work');

    expect(await f.read(change)).toMatchObject({ foreignRecords: [record] });
  });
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

  it('are foreign in the version of a commit of the host', { timeout: 60_000 }, async () => {
    const f = await repository();
    const shared = await f.commit('work', { ...WORK, [record]: '1\n' });
    await f.commit('work', { [record]: 'theirs\n' });
    const change = f.merge('squash');
    // Its commit was never on the branch here, so the log of the branch does not have it.
    git(f.root, 'branch', '-q', '-D', 'work');
    git(f.root, 'branch', '-q', 'work', shared);

    expect((await f.read(change))!.foreignRecords).toEqual([record]);
  });

  it('are foreign in a version the branch never had', { timeout: 60_000 }, async () => {
    const f = await repository();
    await f.commit('work', { ...WORK, [record]: '1\n' });
    const change = f.merge('squash');
    await f.commit('main', { [record]: 'main\n' });

    expect((await f.read(change))!.foreignRecords).toEqual([record]);
  });
});

describe('a record that somebody returned to an earlier version', () => {
  const record = 'specs/active/one/state.json';
  const versions = async () => {
    const f = await repository();
    await f.commit('work', { [record]: '1\n' });
    await f.commit('work', { ...WORK, [record]: '2\n' });

    return f;
  };

  it.each(['squash', 'merge', 'rebase'] as const)(
    'on main is foreign after a %s, unless the work was taken back with it',
    { timeout: 60_000 },
    async (method) => {
      const f = await versions();
      await f.commit('main', { 'other.txt': 'main\n' });
      const change = f.merge(method);
      for (const version of ['1\n', null]) {
        await f.commit('main', { [record]: version });
        expect(await f.read(change)).toMatchObject({ foreignRecords: [record] });
        git(f.root, 'reset', '-q', '--hard', change.mergeCommit);
      }

      if (method !== 'rebase') {
        f.revert('main', ...(method === 'merge' ? ['-m', '1'] : []));
        expect(await f.read(change)).toMatchObject({ foreignRecords: [], takenBack: {} });
      }
    },
  );

  it('is not foreign when the last of two was taken back', { timeout: 60_000 }, async () => {
    const f = await repository();
    await f.commit('work', { 'a.txt': WORK['a.txt'], [record]: '1\n' });
    const first = f.merge('squash');
    git(f.root, 'checkout', '-q', 'work');
    git(f.root, 'merge', '-q', '--no-edit', 'main');
    git(f.root, 'checkout', '-q', 'main');
    await f.commit('work', { 'new.txt': WORK['new.txt'], [record]: '2\n' });
    const second = f.merge('squash');
    f.revert('main');

    expect(await f.read(first, second)).toMatchObject({
      foreignRecords: [],
      takenBack: { references: ['#2'] },
    });
  });

  it('is told apart also where the work is not known', { timeout: 60_000 }, async () => {
    const f = await versions();
    const change = f.merge('squash');
    git(f.root, 'checkout', '-q', '-B', 'work', 'main~1');
    await f.commit('work', { 'a.txt': text({ 3: 'joined' }), [record]: '3\n' });
    const read = async () => {
      // The log that counts is the one of the branch checked out.
      git(f.root, 'checkout', '-q', 'work');
      const found = await f.read(change);
      git(f.root, 'checkout', '-q', 'main');

      return found;
    };

    const unsure = { changes: [], unsure: true };
    expect(await read()).toMatchObject({ ...unsure, foreignRecords: [] });

    await f.commit('main', { [record]: null });
    expect(await read()).toMatchObject({ ...unsure, foreignRecords: [record] });
    git(f.root, 'reset', '-q', '--hard', 'main~1');
    git(f.root, 'revert', '--no-edit', 'main');
    expect(await read()).toMatchObject({ ...unsure, foreignRecords: [] });
  });

  it(
    'on the branch of the remote is foreign after a rebase here',
    { timeout: 60_000 },
    async () => {
      const f = await versions();
      git(f.root, 'branch', '-q', 'theirs', 'work');
      await f.commit('main', { 'other.txt': 'main\n' });
      git(f.root, 'checkout', '-q', 'work');
      vi.stubEnv('GIT_COMMITTER_DATE', '2020-01-01T00:00:00Z');
      git(f.root, 'rebase', '-q', 'main');
      vi.unstubAllEnvs();
      const read = async () => {
        git(f.root, 'checkout', '-q', 'work');

        return readUpstream(f.root, {
          head: git(f.root, 'rev-parse', 'work'),
          commit: git(f.root, 'rev-parse', 'theirs'),
          isRecord: (path) => path === record,
        });
      };

      expect(await read()).toMatchObject({ foreignRecords: [], update: { records: [record] } });
      for (const version of ['1\n', null, 'theirs\n']) {
        git(f.root, 'checkout', '-q', 'theirs');
        await f.commit('theirs', { [record]: version });
        expect(await read()).toMatchObject({ foreignRecords: [record] });
        git(f.root, 'branch', '-q', '-f', 'theirs', 'theirs~1');
      }

      git(f.root, 'checkout', '-q', 'theirs');
      await f.commit('theirs', { 'theirs.txt': 'theirs\n' });
      expect(await read()).toMatchObject({ foreignRecords: [] });

      // Without the log, as in another clone, nobody can tell whose an older version is.
      const work = await f.commit('work', { [record]: '3\n' });
      git(f.root, 'checkout', '-q', '--detach');
      git(f.root, 'branch', '-q', '-D', 'work');
      git(f.root, 'branch', '-q', 'work', work);
      expect(await read()).toMatchObject({ foreignRecords: [record] });
    },
  );
});

describe('a record that both sides have alike, or both deleted, is not foreign', () => {
  const record = 'specs/active/one/state.json';
  const SAME = [['changed', '2\n'] as const, ['deleted', null] as const];

  it.each(SAME)('%s on main and on the branch', { timeout: 60_000 }, async (_, version) => {
    const f = await repository({ [record]: '0\n' });
    await f.commit('work', { ...WORK, [record]: '1\n' });
    const change = f.merge('squash');
    await f.commit('main', { [record]: version });
    expect(await f.read(change)).toMatchObject({ foreignRecords: [record] });

    await f.commit('work', { [record]: version });
    const found = (await f.read(change))!;
    expect(found.foreignRecords).toEqual([]);
    expect(await f.merged(found.update, record)).toEqual([version ?? undefined]);
  });

  it.each(SAME)(
    '%s in a commit that another clone replaced on the remote',
    { timeout: 60_000 },
    async (_, version) => {
      const f = await repository({ [record]: '0\n' });
      await f.commit('work', { ...WORK, [record]: version });
      // The same files under another message, which the log of the branch does not know.
      const commit = git(f.root, 'commit-tree', 'work^{tree}', '-p', 'main', '-m', 'amended');
      git(f.root, 'checkout', '-q', 'work');
      const isRecord = (path: string) => path === record;
      const head = git(f.root, 'rev-parse', 'work');

      const { foreignRecords, update } = (await readUpstream(f.root, { head, commit, isRecord }))!;
      expect(foreignRecords).toEqual([]);
      const tree = await treeOfUpdate(f.root, update);
      const side = git(f.root, 'commit-tree', tree, '-p', commit, '-m', 'side');
      git(f.root, 'merge', '-q', '--no-edit', side);
      expect(git(f.root, 'diff', '--name-only', head, 'HEAD')).toBe('');
    },
  );
});

describe('a merged change request does not concern the update', () => {
  it(
    'when it is unknown here, not in main, in it already, or into another branch',
    {
      timeout: 60_000,
    },
    async () => {
      const f = await repository();
      await f.commit('work', WORK);
      const change = f.merge('squash');

      expect(await f.read({ ...change, base: 'release/1.4' })).toBeUndefined();
      expect(await f.read({ ...change, headCommit: 'f'.repeat(40) })).toBeUndefined();
      expect(await f.read({ ...change, mergeCommit: change.headCommit })).toBeUndefined();
      expect(await f.read({ ...change, mergeCommit: '--all' })).toBeUndefined();
      expect(await f.read()).toBeUndefined();

      git(f.root, 'checkout', '-q', 'work');
      git(f.root, 'merge', '-q', '--no-edit', '-X', 'ours', 'main');
      expect(await f.read(change)).toBeUndefined();
    },
  );

  it('when it is of an older branch of the same name', { timeout: 60_000 }, async () => {
    const f = await repository();
    await f.commit('work', WORK);
    const change = f.merge('squash');
    // The new one starts where main does not have that merge yet.
    git(f.root, 'checkout', '-q', '-B', 'work', 'main~1');
    await f.commit('work', { 'own.txt': 'own\n' });
    expect(await f.read(change)).toBeUndefined();

    // In a file of it only the text can tell, and that is no proof: nothing is said of its work.
    await f.commit('work', { 'a.txt': text({ 9: 'own' }) });
    const found = (await f.read(change))!;
    expect(found).toMatchObject({ changes: [], foreignRecords: [], rewritten: [] });
    expect(found).not.toHaveProperty('takenBack');
    expect(await f.merged(found.update, 'a.txt', 'new.txt', 'own.txt')).toEqual([
      text({ 3: 'work', 9: 'own', 15: 'work too' }),
      WORK['new.txt'],
      'own\n',
    ]);
  });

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
