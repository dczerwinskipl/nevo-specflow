import { mkdir, readdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, describe, expect, it, vi } from 'vitest';

import { askGitOnce } from '../../src/git/ask-once';
import { withScratchObjects } from '../../src/git/scratch-objects';
import { compareBranch } from '../../src/specs/branch-update/comparison';
import type { MergedChange, MergedFacts } from '../../src/specs/branch-update/merged-changes';
import { git } from '../support/git-project';
import { removeRepositories, repository, text, WORK, type Files } from '../support/merged-work';

/**
 * Whether the integration branch has the work of the branch. The answer that must never be wrong is
 * `integrated`: every case below in which `main` lacks work of the branch expects another one.
 */

afterEach(async () => {
  vi.unstubAllEnvs();
  await removeRepositories();
});

type Repository = Awaited<ReturnType<typeof repository>>;

const compare = ({ root }: Repository, merged: MergedFacts) =>
  askGitOnce(() =>
    withScratchObjects(root, () =>
      compareBranch({
        root,
        head: git(root, 'rev-parse', 'work'),
        integration: { branch: 'main', commit: git(root, 'rev-parse', 'main') },
        merged,
        recordDirectories: ['specs/active/one'],
        archived: false,
      }),
    ),
  );

const INTEGRATED = { state: 'integrated' };
const HOST_UNREAD = { state: 'unknown', reason: 'host-unread' };
const own: Files = { 'own.txt': 'own\n' };

/** Merges `main` into the branch, as Update branch does. */
const update = ({ root }: Repository) => {
  git(root, 'checkout', '-q', 'work');
  git(root, 'merge', '-q', '--no-edit', 'main');
  git(root, 'checkout', '-q', 'main');
};

/** The branch with its work in one squash. */
const squashed = async (files: Files = WORK) => {
  const f = await repository();
  await f.commit('work', files);

  return { f, change: f.merge('squash') };
};

describe('work of the branch that main has', { timeout: 60_000 }, () => {
  it('is integrated after a squash, although its commits are not in main', async () => {
    const { f, change } = await squashed({ ...WORK, 'specs/active/one/state.json': '1\n' });
    // Later work of others at the same places, and a newer record here.
    await f.commit('main', { 'a.txt': text({ 3: 'main', 15: 'work too' }), 'other.txt': 'main\n' });
    await f.commit('work', { 'specs/active/one/state.json': '2\n' });

    expect(await compare(f, [change])).toEqual({
      commits: { total: 2, merged: [{ reference: '#1', count: 1 }], rest: 1 },
      conflicts: { state: 'none' },
      integration: INTEGRATED,
    });
    // By Git alone the same branch conflicts, and it cannot be told why.
    expect(await compare(f, 'unknown')).toMatchObject({
      commits: { total: 2, merged: [], rest: 2 },
      conflicts: { state: 'exact', paths: ['a.txt', 'specs/active/one/state.json'] },
      integration: HOST_UNREAD,
    });
  });

  it('is integrated without the host when a merge would bring nothing', async () => {
    const { f } = await squashed();
    await f.commit('main', { 'other.txt': 'main\n' });

    expect((await compare(f, 'unknown')).integration).toEqual(INTEGRATED);
  });

  it('is integrated when others renamed the files, or changed their line endings', async () => {
    const { f, change } = await squashed();
    await f.commit('main', { 'new.txt': null, 'moved.txt': WORK['new.txt'] });
    await f.commit('main', { 'a.txt': WORK['a.txt'].replaceAll('\n', '\r\n') });
    expect((await compare(f, [change])).integration).toEqual(INTEGRATED);

    const later = await squashed();
    update(later.f);
    await later.f.commit('main', { 'new.txt': null, 'moved.txt': WORK['new.txt'] });
    expect((await compare(later.f, [later.change])).integration).toEqual(INTEGRATED);
  });

  it('is integrated when its commits change nothing together', async () => {
    const f = await repository();
    await f.commit('work', own);
    await f.commit('work', { 'own.txt': null });
    await f.commit('main', { 'other.txt': 'main\n' });

    expect(await compare(f, [])).toMatchObject({
      commits: { total: 2, merged: [], rest: 2 },
      integration: INTEGRATED,
    });
  });

  it('counts the commits of two squashes, also after an update', async () => {
    const { f, change } = await squashed();
    await f.commit('work', own);
    await f.commit('work', { 'own.txt': 'more\n' });
    const second = f.merge('squash');
    const merged = [
      { reference: '#1', count: 1 },
      { reference: '#2', count: 2 },
    ];
    expect(await compare(f, [second, change])).toMatchObject({
      commits: { total: 3, merged, rest: 0 },
      integration: INTEGRATED,
    });

    update(f);
    await f.commit('main', { 'other.txt': 'main\n' });
    // The merge of main is the one commit more.
    expect(await compare(f, [second, change])).toMatchObject({
      commits: { total: 4, merged, rest: 1 },
      integration: INTEGRATED,
    });
    // Without the host: the files of the branch are the same in main.
    expect((await compare(f, 'unknown')).integration).toEqual(INTEGRATED);
  });
});

describe('work of the branch that main does not have', { timeout: 60_000 }, () => {
  it('is only what came after the squash', async () => {
    const { f, change } = await squashed();
    await f.commit('main', { 'a.txt': text({ 3: 'main', 15: 'work too' }) });
    await f.commit('work', own);
    expect(await compare(f, [change])).toEqual({
      commits: { total: 2, merged: [{ reference: '#1', count: 1 }], rest: 1 },
      conflicts: { state: 'none' },
      integration: { state: 'changes', base: change.headCommit, paths: ['own.txt'], total: 1 },
    });

    await f.commit('work', { 'a.txt': text({ 3: 'later', 15: 'work too' }) });
    expect(await compare(f, [change])).toMatchObject({
      conflicts: { state: 'exact', paths: ['a.txt'], total: 1 },
      integration: { state: 'changes', paths: ['a.txt', 'own.txt'], total: 2 },
    });
  });

  it('is known without the host once main is in the branch', async () => {
    const { f } = await squashed();
    update(f);
    await f.commit('work', own);

    expect((await compare(f, 'unknown')).integration).toEqual({
      state: 'changes',
      base: git(f.root, 'rev-parse', 'main'),
      paths: ['own.txt'],
      total: 1,
    });
  });

  const taken = (change: MergedChange, start: string) => ({
    references: [change.reference].filter(Boolean),
    base: start,
    paths: ['a.txt', 'new.txt'],
    total: 2,
  });

  it('is the work of a squash that was reverted', async () => {
    const { f, change } = await squashed();
    const start = git(f.root, 'merge-base', 'main', 'work');
    f.revert('HEAD');

    expect((await compare(f, [change])).integration).toMatchObject({
      state: 'changes',
      paths: ['a.txt', 'new.txt'],
      takenBack: taken(change, start),
    });
    expect((await compare(f, 'unknown')).integration).toEqual(HOST_UNREAD);
  });

  it('is the work of a squash that was reverted after the branch had got it back', async () => {
    const { f, change } = await squashed();
    const start = git(f.root, 'merge-base', 'main', 'work');
    update(f);
    f.revert('HEAD');

    // For Git there is nothing to merge: only main changed something since the update.
    expect(git(f.root, 'merge-tree', '--write-tree', 'main', 'work')).toBe(
      git(f.root, 'rev-parse', 'main^{tree}'),
    );
    expect((await compare(f, [change])).integration).toMatchObject({
      state: 'changes',
      total: 2,
      takenBack: taken(change, start),
    });
    expect((await compare(f, 'unknown')).integration).toEqual(HOST_UNREAD);

    // The next update takes the revert, and then the branch has nothing more than main.
    update(f);
    await f.commit('main', { 'other.txt': 'main\n' });
    expect((await compare(f, [change])).integration).toEqual(INTEGRATED);
  });

  it('is the work of a merge commit that was reverted, with and without the host', async () => {
    const f = await repository();
    await f.commit('work', WORK);
    await f.commit('main', { 'other.txt': 'main\n' });
    const start = git(f.root, 'merge-base', 'main', 'work');
    const change = f.merge('merge');
    expect((await compare(f, 'unknown')).integration).toEqual(INTEGRATED);
    f.revert('HEAD', '-m', '1');

    expect((await compare(f, [change])).integration).toMatchObject({
      state: 'changes',
      takenBack: taken(change, start),
    });
    for (const facts of ['unknown', []] as const) {
      expect(await compare(f, facts)).toMatchObject({
        commits: { total: 0 },
        conflicts: { state: 'none' },
        integration: { takenBack: taken({ ...change, reference: '' }, start) },
      });
    }
  });

  it('is not known when the merged commits were rewritten, or are not here', async () => {
    const { f, change } = await squashed();
    git(f.root, 'checkout', '-q', '-B', 'work', 'main~1');
    await f.commit('work', { ...WORK, 'a.txt': text({ 3: 'joined', 15: 'work too' }) });
    expect((await compare(f, [change])).integration).toEqual({
      state: 'unknown',
      reason: 'history-rewritten',
    });

    const missing = { ...change, headCommit: 'f'.repeat(40) };
    expect((await compare(f, [missing])).integration).toEqual({
      state: 'unknown',
      reason: 'merged-commits-missing',
    });
  });

  it('is not known when main lost a part before the branch was updated and no host names it', async () => {
    const f = await repository();
    await f.commit('work', WORK);
    const first = f.merge('merge');
    f.revert('HEAD', '-m', '1');
    await f.commit('work', own);
    const second = f.merge('squash');

    // A merge brings nothing, because for Git main has seen the reverted commit.
    expect((await compare(f, [])).integration).toEqual({
      state: 'unknown',
      reason: 'merged-without-request',
    });
    expect((await compare(f, [first, second])).integration).toMatchObject({
      takenBack: { references: ['#1'], paths: ['a.txt', 'new.txt'] },
    });
  });

  it('is a submodule that .gitmodules says to ignore', async () => {
    const f = await repository({
      '.gitmodules': '[submodule "lib"]\n\tpath = lib\n\tignore = all\n',
    });
    git(f.root, 'checkout', '-q', 'work');
    git(f.root, 'update-index', '--add', '--cacheinfo', `160000,${'1'.repeat(40)},lib`);
    git(f.root, 'commit', '-q', '-m', 'a submodule');

    expect((await compare(f, [])).integration).toMatchObject({ paths: ['lib'] });
  });
});

it('starts no merge program of the repository', { timeout: 60_000 }, async () => {
  const f = await repository({ '.gitattributes': 'a.txt merge=ours\n' });
  git(f.root, 'config', 'merge.ours.driver', 'true');
  await f.commit('work', { 'a.txt': WORK['a.txt'] });
  await f.commit('main', { 'a.txt': text({ 3: 'main' }) });

  // With it Git keeps the file of main, as if the branch had brought nothing.
  const reason = { state: 'unknown', reason: 'merge-program' };
  expect(await compare(f, [])).toMatchObject({ conflicts: reason, integration: reason });
});

it('writes nothing to the repository and leaves no folder', { timeout: 60_000 }, async () => {
  const { f, change } = await squashed();
  f.revert('HEAD');
  await f.commit('work', { 'a.txt': text({ 9: 'own' }) });
  await f.commit('main', { 'a.txt': text({ 9: 'main' }) });
  const linked = `${f.root}-linked`;
  git(f.root, 'worktree', 'add', '-q', '--detach', linked, 'work');
  const objects = () => git(f.root, 'count-objects', '-v');
  const before = objects();
  // Other test files make such folders at the same time.
  const temporary = join(f.root, '.git', 'temporary');
  await mkdir(temporary);
  for (const name of ['TMPDIR', 'TMP', 'TEMP']) {
    vi.stubEnv(name, temporary);
  }

  expect(tmpdir()).toBe(temporary);

  const inLinked = await compare({ ...f, root: linked }, [change]);
  expect(inLinked).toMatchObject({ conflicts: { state: 'exact' } });
  expect(await compare(f, [change])).toEqual(inLinked);
  expect(objects()).toBe(before);
  expect(await readdir(temporary)).toEqual([]);
  git(f.root, 'worktree', 'remove', '--force', linked);
});
