import { mkdir, readdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, describe, expect, it, vi } from 'vitest';

import { askGitOnce } from '../../src/git/ask-once';
import { withScratchObjects } from '../../src/git/scratch-objects';
import { compareBranch, COMPARING } from '../../src/specs/branch-update/comparison';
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

const compare = async ({ root }: Repository, merged: MergedFacts) => {
  const comparison = await askGitOnce(() =>
    withScratchObjects(
      root,
      () =>
        compareBranch({
          root,
          head: git(root, 'rev-parse', 'work'),
          integration: { branch: 'main', commit: git(root, 'rev-parse', 'main') },
          merged,
          recordDirectories: ['specs/active/one'],
          archived: false,
        }),
      COMPARING,
    ),
  );
  // In no case here: a branch with nothing to integrate would stop its update.
  if (comparison.integration.state === 'integrated' && comparison.conflicts.state === 'exact') {
    expect(comparison.conflicts.paths.filter((path) => !path.startsWith('specs/'))).toEqual([]);
  }

  return comparison;
};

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

/** Versions of a file, `|` between its lines; `main`: what others made of it before the squash. */
interface Versions {
  readonly start: string;
  readonly main?: string;
  readonly work: string;
  readonly later: readonly string[];
}

/** Nothing shows this work but the number of its lines. Others change a line far from it. */
const equalBlocks = {
  block: {
    start: 'x|p()|q()|p()|q()|z|m|w',
    work: 'x|p()|q()|z|m|w',
    later: ['x|p()|q()|z|m|w', 'x|p()|q()|z|m|w2'],
  },
  line: {
    start: 'x|log();|log();|log();|z|m|w',
    work: 'x|log();|log();|z|m|w',
    later: ['x|log();|log();|z|m|w', 'x|log();|log();|z|m|w2'],
  },
};
const putBack = (versions: Versions, last: string): Versions => ({
  ...versions,
  later: [...versions.later, last],
});

/** Each file in its own history on `main`, for a branch as it was and one with the first later commit. */
const followed = async (files: Readonly<Record<string, Versions>>) => {
  const all = (versionOf: (versions: Versions) => string | undefined): Files =>
    Object.fromEntries(
      Object.entries(files).flatMap(([name, versions]) => {
        const version = versionOf(versions);

        return version === undefined ? [] : [[name, `${version.replaceAll('|', '\n')}\n`]];
      }),
    );
  const f = await repository(all(({ start }) => start));
  await f.commit(
    'work',
    all(({ work }) => work),
  );
  const before = all(({ main }) => main);
  if (Object.keys(before).length > 0) {
    await f.commit('main', before);
  }

  const change = f.merge('squash');
  const plain = git(f.root, 'rev-parse', 'work');
  const steps = Math.max(...Object.values(files).map(({ later }) => later.length));
  let updated = plain;
  for (let step = 0; step < steps; step += 1) {
    await f.commit(
      'main',
      all(({ later }) => later[step]),
    );
    if (step === 0) {
      git(f.root, 'checkout', '-q', 'work');
      git(f.root, 'merge', '-q', '--no-edit', '-X', 'theirs', 'main');
      updated = git(f.root, 'rev-parse', 'work');
      git(f.root, 'checkout', '-q', 'main');
    }
  }

  return {
    async compared(facts: MergedFacts = [change]) {
      const found = [];
      for (const [head, commit] of Object.entries({ plain, updated })) {
        git(f.root, 'branch', '-f', 'work', commit);
        found.push({ head, comparison: await compare(f, facts) });
      }

      return found;
    },
  };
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
      // One of the two lines in a.txt.
      changedLater: [{ reference: '#1', files: 1 }],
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

  it.each([true, false])(
    'is integrated when others changed a part of it later (updated: %s)',
    async (isUpdated) => {
      const { f, change } = await squashed();
      if (isUpdated) {
        update(f);
      }

      await f.commit('main', { 'a.txt': text({ 15: 'work too' }), 'new.txt': 'one\nthree\n' });
      expect(await compare(f, [change])).toMatchObject({
        // Update branch follows main here, and brings nothing back.
        conflicts: { state: 'none' },
        integration: INTEGRATED,
        changedLater: [{ reference: '#1', files: 2 }],
      });
    },
  );

  it('is integrated when others took back a part of it, which is counted', async () => {
    const f = await repository();
    // Beside a line of its own: one order, and one repeated line.
    const work = { 9: 'log();', 15: 'log();' };
    await f.commit('main', { 'a.txt': text(work) });
    update(f);
    await f.commit('work', {
      'a.txt': text({ ...work, 3: 'line 4', 4: 'line 3', 12: 'line 12\nlog();', 18: 'own' }),
    });
    const change = f.merge('squash');
    expect(await compare(f, [change])).not.toHaveProperty('changedLater');

    await f.commit('main', { 'a.txt': text({ ...work, 12: 'line 12\nlog();', 18: 'own' }) });
    const part = { integration: INTEGRATED, changedLater: [{ reference: '#1', files: 1 }] };
    expect(await compare(f, [change])).toMatchObject(part);

    // Also when the line beside it changes with it.
    for (const beside of ['line 12', 'main']) {
      const left = { ...work, 3: 'line 4', 4: 'line 3', 12: beside, 18: 'own' };
      await f.commit('main', { 'a.txt': text(left) });
      expect(await compare(f, [change])).toMatchObject(part);
    }
  });

  it('is integrated when others change what is beside its removed lines', async () => {
    const f = await followed({
      'line before': { start: 'a|b|c||z', work: 'a|c||z', later: ['a2|c||z'] },
      'line after': {
        start: '{|"a": 1|"b": 2|"c": 3|}',
        work: '{|"a": 1|"c": 3|}',
        later: ['{|"a": 1|"c": 4|}'],
      },
      'line there': { start: 'a|b|c||z', work: 'a|c||z', later: ['a|d|c||z'] },
      'line at the end': { start: 'a|b|c', work: 'a|b', later: ['a|b|d', 'a|b|d|e'] },
      'line on main before': { start: 'x|b||c|d', main: 'x|b||c2|d', work: 'x||c|d', later: [] },
      'its line again': {
        start: 'a|b|c|d',
        work: 'a|b|own|c|d',
        later: ['a|b|own|c|d', 'a|b|c|d', 'a|b|c2|d', 'a|b|own|c2|d'],
      },
      'one of two equal blocks': equalBlocks.block,
      'one of three equal lines': equalBlocks.line,
    });

    for (const { head, comparison } of await f.compared()) {
      expect(comparison.integration, head).toEqual(INTEGRATED);
      expect(comparison, head).not.toHaveProperty('changedLater');
    }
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
    expect(await compare(f, [change])).toMatchObject({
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

  it('is a removed line that a merge of both sides keeps', async () => {
    const union = '- wrong\n';
    const f = await repository({ '.gitattributes': 'log.md merge=union\n', 'log.md': union });
    await f.commit('work', { ...own, 'log.md': '' });
    await f.commit('main', { ...own, 'log.md': `${union}- theirs\n` });
    expect(await compare(f, [])).toMatchObject({
      conflicts: { state: 'none' },
      integration: { state: 'changes', paths: ['log.md'] },
    });
    expect(await compare(f, 'unknown')).toMatchObject({ integration: HOST_UNREAD });

    // Main has it all, and more entries since.
    const all = await repository({ '.gitattributes': 'log.md merge=union\n', 'log.md': union });
    await all.commit('work', { ...own, 'log.md': `${union}- mine\n` });
    const change = all.merge('squash');
    await all.commit('main', { 'log.md': `${union}- mine\n- theirs\n` });
    expect((await compare(all, [change])).integration).toEqual(INTEGRATED);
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

  it('is the work of a merge commit that was reverted before a later squash', async () => {
    const f = await repository();
    await f.commit('work', WORK);
    const first = f.merge('merge');
    f.revert('HEAD', '-m', '1');
    await f.commit('work', own);
    const second = f.merge('squash');

    // A merge brings nothing, because for Git main has seen the reverted commit.
    for (const [facts, references] of [
      [[], []],
      ['unknown', []],
      [[first, second], ['#1']],
    ] as const) {
      expect((await compare(f, facts)).integration).toMatchObject({
        takenBack: { references, paths: ['a.txt', 'new.txt'] },
      });
    }
  });

  /** The branch gets the merge first, or never. */
  const both = [
    ['updated', update],
    ['not updated', () => undefined],
  ] as const;

  it.each(both)('is a squash that was reverted under another name (%s)', async (_, learn) => {
    const revert = ({ revert: undo }: Repository) => undo('HEAD');
    const renamed = { 'a.txt': null, 'b.txt': text() };
    for (const steps of [
      [revert, ({ commit }: Repository) => commit('main', renamed)],
      [
        ({ commit }: Repository) =>
          commit('main', {
            ...renamed,
            'b.txt': WORK['a.txt'],
            'new.txt': null,
            'moved.txt': WORK['new.txt'],
          }),
        ({ commit }: Repository) => commit('main', { 'b.txt': text(), 'moved.txt': null }),
      ],
    ]) {
      const { f, change } = await squashed();
      learn(f);
      for (const step of steps) {
        await step(f);
      }

      expect((await compare(f, [change])).integration).toMatchObject({
        state: 'changes',
        takenBack: { paths: ['a.txt', 'new.txt'], total: 2 },
      });
    }
  });

  it.each(both)('is a reverted line that others have elsewhere, too (%s)', async (_, learn) => {
    const f = await repository();
    await f.commit('work', { 'a.txt': text({ 3: 'line 3\nreturn undefined;' }) });
    const change = f.merge('squash');
    const squash = git(f.root, 'rev-parse', 'main');
    learn(f);
    await f.commit('main', {
      'a.txt': text({ 3: 'line 3\nreturn undefined;', 15: 'line 15\nreturn undefined;' }),
    });
    f.revert(squash);

    expect((await compare(f, [change])).integration).toMatchObject({
      state: 'changes',
      takenBack: { references: ['#1'], paths: ['a.txt'] },
    });
  });

  it.each(both)('is a reverted squash with something else in its place (%s)', async (_, learn) => {
    const { f, change } = await squashed();
    learn(f);
    f.revert('HEAD');
    await f.commit('main', { 'a.txt': text({ 3: 'else', 15: 'else too' }), 'new.txt': 'else\n' });

    expect((await compare(f, [change])).integration).toMatchObject({
      state: 'changes',
      takenBack: { references: ['#1'], paths: ['a.txt', 'new.txt'] },
    });
  });

  it('is not known when a second merge has no name, and was reverted', async () => {
    const { f, change } = await squashed();
    await f.commit('work', own);
    f.merge('squash');
    update(f);
    f.revert('HEAD');

    expect((await compare(f, [change])).integration).toEqual({
      state: 'unknown',
      reason: 'merged-without-request',
    });
  });

  it('is not known when a merge without a name was reverted under another name', async () => {
    const { f } = await squashed();
    await f.commit('main', { 'a.txt': null, 'b.txt': WORK['a.txt'] });
    update(f);
    await f.commit('main', { 'b.txt': text() });

    expect((await compare(f, [])).integration).toEqual({
      state: 'unknown',
      reason: 'merged-without-request',
    });
  });

  it('is the work of the second of two squashes, although the first is still there', async () => {
    const f = await repository();
    await f.commit('work', { 'a.txt': text({ 3: 'one' }) });
    const first = f.merge('squash');
    // The branch did not get the first one back, so its request brings both.
    await f.commit('work', { 'a.txt': text({ 3: 'one', 15: 'two' }) });
    const second = f.merge('squash');
    update(f);
    f.revert('HEAD');

    expect((await compare(f, [first, second])).integration).toMatchObject({
      state: 'changes',
      takenBack: { references: ['#2'], paths: ['a.txt'] },
    });
  });

  it('is not known when the branch it started on was squashed and reverted', async () => {
    const f = await repository();
    // The work of the other branch, whose merge no request of this branch names.
    await f.commit('work', WORK);
    f.merge('squash');
    const squash = git(f.root, 'rev-parse', 'main');
    update(f);
    await f.commit('work', own);
    const second = f.merge('squash');
    // Others changed its files, and its lines are all there: also in one Git shows no lines of.
    await f.commit('main', {
      '.gitattributes': 'a.txt -diff\n',
      'a.txt': text({ 3: 'work', 9: 'main', 15: 'work too' }),
    });
    expect((await compare(f, [second])).integration).toEqual(INTEGRATED);

    f.revert(squash);

    expect((await compare(f, [second])).integration).toEqual({
      state: 'unknown',
      reason: 'merged-without-request',
    });
  });

  /** Work that single lines do not show: the file has none that only the work brought. */
  const without = (start: string, work: string, equal: string) => ({ start, work, equal });
  const places = {
    'a repeated statement more': without('one\nlog();\ntwo', 'one\nlog();\ntwo\nlog();', 'log();'),
    'a repeated statement less': without('one\nlog();\ntwo\nlog();', 'one\nlog();\ntwo', 'log();'),
    'statements in another order': without('one\nlog();\ntwo', 'two\nlog();\none', 'log();'),
    'an indentation in YAML': without('a:\n  b: 1\n  c: 2', 'a:\n  b: 1\nc: 2', 'c: 2'),
    'an indentation in Python': without(
      'if x:\n    a()\nb()',
      'if x:\n    a()\n    b()',
      '    b()',
    ),
  };

  it.each(Object.entries(places))('is %s that was taken back', async (_, work) => {
    const { equal } = work;
    /** The place of the work, a place of others and one where they write an equal line. */
    const file = (place: string, others = 'others', end = 'end') =>
      ({ 'a.txt': `start\n${place}\nmiddle\n${others}\n${end}\n` }) as const;
    const f = await repository(file(work.start));
    await f.commit('work', file(work.work));
    const change = f.merge('squash');
    await f.commit('main', file(work.work, `others\n${equal}`));
    const notUpdated = git(f.root, 'rev-parse', 'work');
    expect((await compare(f, [change])).integration).toEqual(INTEGRATED);
    update(f);
    await f.commit('main', file(work.work, `others\n${equal}`, 'later'));
    for (const facts of [[change], []]) {
      expect((await compare(f, facts)).integration).toEqual(INTEGRATED);
    }

    await f.commit('main', file(work.start, `others\n${equal}`, 'later'));
    await f.commit('main', file(work.start, `others\n${equal}`, `later\n${equal}`));
    const taken = { state: 'changes', takenBack: { references: ['#1'], paths: ['a.txt'] } };
    expect((await compare(f, [change])).integration).toMatchObject(taken);
    expect((await compare(f, [])).integration).toEqual({
      state: 'unknown',
      reason: 'merged-without-request',
    });
    git(f.root, 'branch', '-f', 'work', notUpdated);
    expect((await compare(f, [change])).integration).toMatchObject(taken);
  });

  it('is a line that was taken back beside other changes', async () => {
    const files = {
      'removed, now elsewhere': {
        start: 'a|b|c|d|e|f',
        work: 'a|c|d|e|f',
        later: ['a|c|d|e|f', 'a|c|d|e|b|f'],
      },
      'reverted, an equal one elsewhere': {
        start: 'a|b|c|d|e|f',
        work: 'a|b|own|c|d|e|f',
        later: ['a|b|own|c|d|e|f', 'a|b|c|d|e|f', 'a|b|c2|d|e|own|f'],
      },
      'another text for a repeated one': {
        start: 'a|return;|b|return;|c',
        work: 'a|return;|b|own|c',
        later: ['a|return;|b|own|c', 'a2|return;|b|own|c', 'a2|return;|b|return;|c'],
      },
      'one of two equal blocks': putBack(equalBlocks.block, 'x|p()|q()|p()|q()|z|m|w2'),
      'one of three equal lines': putBack(equalBlocks.line, 'x|log();|log();|log();|z|m|w2'),
      'one more, beside a new line that the branch has': {
        start: 'a|log();|log();|z',
        work: 'a|log();|log();|log();|z',
        later: ['a|log();|new|log();|log();|z', 'a|new|log();|log();|z'],
      },
    };
    const f = await followed(files);

    for (const { head, comparison } of await f.compared()) {
      expect(comparison.integration, head).toMatchObject({
        state: 'changes',
        takenBack: { paths: Object.keys(files).sort() },
      });
    }
  });

  it.each([
    ['block', 'x|p()|q()|p()|q()|z|m|w2'],
    ['line', 'x|log();|log();|log();|z|m|w2'],
  ] as const)('is an equal %s that was put back, without the host', async (kind, last) => {
    const kept = await followed({ 'a.txt': equalBlocks[kind] });
    expect((await kept.compared([])).at(-1)?.comparison.integration).toEqual(INTEGRATED);
    const back = await followed({ 'a.txt': putBack(equalBlocks[kind], last) });
    expect((await back.compared([])).at(-1)?.comparison.integration).toEqual({
      state: 'unknown',
      reason: 'merged-without-request',
    });
  });

  it('is a single line, also when others write an equal one after the revert', async () => {
    const f = await repository();
    await f.commit('work', { 'a.txt': text({ 3: 'line 3\nreturn undefined;' }) });
    const change = f.merge('squash');
    update(f);
    f.revert('HEAD');
    await f.commit('main', { 'a.txt': text({ 15: 'line 15\nreturn undefined;' }) });
    const taken = { state: 'changes', takenBack: { references: ['#1'], paths: ['a.txt'] } };
    expect((await compare(f, [change])).integration).toMatchObject(taken);

    // The work itself, next to a later change.
    await f.commit('main', { 'a.txt': text({ 3: 'line 3\nreturn undefined;', 9: 'main' }) });
    expect((await compare(f, [change])).integration).toEqual(INTEGRATED);
  });

  it('is an order of blocks between equal lines, although neighbours do not show it', async () => {
    const blocks = (...names: readonly string[]) => ({
      'a.txt': names.map((name) => `log();\n${name}\n`).join('') + 'log();\n',
    });
    const f = await repository(blocks('one', 'two', 'three'));
    await f.commit('work', blocks('two', 'one', 'three'));
    const change = f.merge('squash');
    expect((await compare(f, [change])).integration).toEqual(INTEGRATED);
    await f.commit('main', blocks('one', 'two', 'main'));

    expect((await compare(f, [change])).integration).toMatchObject({ state: 'changes' });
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

it('reads a file as often for many changes as for a few', { timeout: 60_000 }, async () => {
  const passes = async (step: number) => {
    const lines = (work: string, last: string) =>
      Array.from({ length: 1200 }, (_, line) =>
        line === 1199 ? last : `line ${String(line)}${line % step === 0 ? work : ''}`,
      ).join('|');
    const f = await followed({
      'a.txt': {
        start: lines('', 'end'),
        work: lines(' work', 'end'),
        later: [lines(' work', 'end'), lines(' work', 'main')],
      },
    });
    const split = vi.spyOn(String.prototype, 'split');
    try {
      expect((await f.compared([])).at(-1)?.comparison.integration).toEqual(INTEGRATED);
      const contents = new Set(
        ['end', 'main'].map((last) => `${lines(' work', last).replaceAll('|', '\n')}\n`),
      );

      return split.mock.contexts.filter((text) => contents.has(String(text))).length;
    } finally {
      split.mockRestore();
    }
  };

  const few = await passes(400);

  expect(few).toBeGreaterThan(0);
  expect(await passes(20)).toBe(few);
});

it('starts no program of the repository', { timeout: 60_000 }, async () => {
  const filtered = await repository({ '.gitattributes': 'a.txt filter=own\n' });
  await filtered.commit('work', { 'a.txt': text({ 3: 'work' }) });
  await filtered.commit('main', { 'a.txt': text({ 15: 'main' }) });
  git(filtered.root, 'config', 'merge.renormalize', 'true');
  git(filtered.root, 'config', 'filter.own.clean', 'touch started; cat');
  expect(await compare(filtered, [])).toMatchObject({ conflicts: { state: 'none' } });
  expect(await readdir(filtered.root)).not.toContain('started');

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
  const linked = join(f.root, 'linked');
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
