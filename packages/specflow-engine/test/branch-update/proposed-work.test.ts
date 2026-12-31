// Whether the integration branch has the work of an open change request, over the commits of a real
// repository. The remote is only its tracking ref: nothing here fetches.
import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import type { SpecFlowEngine } from '../../src/application';
import { readProposedWork, type MergedFacts } from '../../src/specs/branch-update';
import { bootstrapProjectHome } from '../../src/testing';

vi.setConfig({ testTimeout: 60_000 });

let sandbox: string;
let work: string;
let engine: SpecFlowEngine;
/** The integration branch when the change request was opened, and its newest commit. */
let start: string;
let head: string;

const git = (...args: string[]) =>
  execFileSync('git', args, { cwd: work, encoding: 'utf8', stdio: 'pipe' }).trim();

type Files = Readonly<Record<string, string | undefined>>;

/** A commit with `files` on top of the first of `parents`; `undefined` deletes one. */
function commit(parents: readonly string[], files: Files): string {
  const env = { ...process.env, GIT_INDEX_FILE: join(sandbox, 'index') };
  const plumb = (args: string[], input = '') =>
    execFileSync('git', args, { cwd: work, encoding: 'utf8', input, env }).trim();
  plumb(['read-tree', parents[0]!]);
  for (const [path, content] of Object.entries(files)) {
    if (content === undefined) {
      plumb(['update-index', '--force-remove', path]);
    } else {
      const blob = plumb(['hash-object', '-w', '--stdin'], content);
      plumb(['update-index', '--add', '--cacheinfo', `100644,${blob},${path}`]);
    }
  }

  const of = parents.flatMap((parent) => ['-p', parent]);

  return git('commit-tree', plumb(['write-tree']), ...of, '-m', 'a commit');
}

/** The answer when the integration branch on the remote is at `tip`. */
function readAt(
  tip: string,
  proposal: { readonly base?: string; readonly headCommit?: string } = {},
  merged: MergedFacts = [],
) {
  git('update-ref', 'refs/remotes/origin/main', tip);

  return readProposedWork(
    engine,
    { branch: 'feature' },
    { base: 'main', baseCommit: tip, headCommit: head, ...proposal },
    merged,
  );
}

const WORK: Files = { 'text.txt': 'one\ntwo\nmine\n', 'new.txt': 'new\n' };
const BEFORE: Files = { 'text.txt': 'one\ntwo\nthree\n', 'new.txt': undefined };
const integrated = (tip: string, localCommits = 0) => ({
  ...{ state: 'integrated', headCommit: head, tip, localCommits },
});
const not = (reason: string) => ({ state: 'not-integrated', reason });

beforeAll(async () => {
  sandbox = await realpath(await mkdtemp(join(tmpdir(), 'nevo-proposed-work-')));
  work = join(sandbox, 'work');
  await mkdir(join(work, '.nevo'), { recursive: true });
  git('init', '-q', '-b', 'main');
  for (const [name, value] of [
    ['core.autocrlf', 'false'],
    ['core.hooksPath', join(sandbox, 'hooks')],
    ['user.name', 'Test'],
    ['user.email', 'test@example.org'],
    ['maintenance.auto', 'false'],
  ] as const) {
    git('config', name, value);
  }

  await writeFile(join(work, '.gitignore'), '.nevo/local/\n');
  await writeFile(
    join(work, '.nevo/config.yaml'),
    'runtime: {}\ngit:\n  enabled: true\n  integrationTargetBranch: main\n',
  );
  await writeFile(join(work, 'text.txt'), BEFORE['text.txt']!);
  git('add', '.');
  git('commit', '-q', '-m', 'initial');
  git('remote', 'add', 'origin', join(sandbox, 'nowhere.git'));
  start = git('rev-parse', 'HEAD');
  head = commit([commit([start], { 'new.txt': 'new\n' })], WORK);
  git('branch', 'feature', head);
  engine = await bootstrapProjectHome(work);
}, 60_000);

afterAll(() => rm(sandbox, { recursive: true, force: true, maxRetries: 6, retryDelay: 100 }));

it('confirms work that a merge, a squash or another branch brought', async () => {
  const merge = commit([start, head], WORK);
  expect(await readAt(merge)).toEqual(integrated(merge));
  // With changes of other files after it.
  const later = commit([merge], { 'other.txt': 'x\n' });
  expect(await readAt(later)).toEqual(integrated(later));

  const squash = commit([start], WORK);
  expect(await readAt(squash)).toEqual(integrated(squash));
  const more = commit([squash], { 'other.txt': 'x\n' });
  expect(await readAt(more)).toEqual(integrated(more));
});

it('confirms nothing of work that is not there, or not all of it', async () => {
  expect(await readAt(start)).toEqual(not('work-missing'));
  expect(await readAt(commit([start], { 'new.txt': 'new\n' }))).toEqual(not('work-missing'));
  const other = commit([start], { ...WORK, 'text.txt': 'one\ntwo\ntheirs\n' });
  expect(await readAt(other)).toEqual(not('work-missing'));
});

it('confirms nothing of work that was merged and taken back', async () => {
  const merge = commit([start, head], WORK);
  const squash = commit([start], WORK);
  const merged = [{ reference: '#7', headCommit: head, mergeCommit: squash, base: 'main' }];
  for (const [tip, facts] of [
    [commit([merge], BEFORE), []],
    [commit([merge], { 'new.txt': undefined }), []],
    // The integration branch was moved to the commit itself.
    [commit([head], BEFORE), []],
    [commit([squash], BEFORE), []],
    [commit([squash], BEFORE), merged],
    [commit([squash], { 'new.txt': undefined }), merged],
  ] as const) {
    expect(await readAt(tip, {}, facts)).toMatchObject({ state: 'not-integrated' });
  }
});

it('goes by the commit of the change request, and counts what only the local branch has', async () => {
  const squash = commit([start], WORK);
  const local = commit([commit([head], { 'local.txt': 'a\n' })], { 'local.txt': 'b\n' });
  git('update-ref', 'refs/heads/feature', local);
  try {
    expect(await readAt(squash)).toEqual(integrated(squash, 2));
    // Somebody else pushed more; the local branch does not have it.
    const pushed = commit([head], { 'theirs.txt': 'x\n' });
    expect(await readAt(squash, { headCommit: pushed })).toEqual(not('work-missing'));
  } finally {
    git('update-ref', 'refs/heads/feature', head);
  }
});

it('confirms nothing for another base, no change, or a commit that is not here', async () => {
  const squash = commit([start], WORK);
  expect(await readAt(squash, { base: 'release' })).toEqual(not('other-base'));
  expect(await readAt(squash, { headCommit: start })).toEqual(not('empty'));
  expect(await readAt(squash, { headCommit: commit([start], {}) })).toEqual(not('empty'));
  expect(await readAt(squash, { headCommit: 'a'.repeat(40) })).toEqual(not('unknown'));
});

describe('a file whose merge keeps the lines of both sides', () => {
  const LOG = 'changelog.md';
  const UNION: Files = { '.gitattributes': `${LOG} merge=union\n` };
  const wrong = '# Changes\n\n- wrong\n';
  const removed = { [LOG]: '# Changes\n\n' };

  /**
   * The change request adds `there` and removes a line. Main took `there`, not the removal, and wrote its
   * own line below the wrong one.
   */
  function readWithout(attributes: Files, there: Files) {
    const base = commit([start], { ...attributes, [LOG]: wrong });
    const headCommit = commit([base], { ...there, ...removed });

    return readAt(commit([commit([base], there)], { [LOG]: `${wrong}- theirs\n` }), {
      headCommit,
    });
  }

  it.each<[string, Files]>([
    ['with other work that main has', { 'new.txt': 'new\n' }],
    ['as the only work', {}],
  ])('hides no line that should be gone, %s', async (_, there) => {
    expect(await readWithout(UNION, there)).toEqual(not('work-missing'));
    git('config', 'merge.default', 'union');
    try {
      expect(await readWithout({}, there)).toEqual(not('work-missing'));
    } finally {
      git('config', '--unset', 'merge.default');
    }
  });

  it('can have all of the work', async () => {
    const base = commit([start], { ...UNION, [LOG]: wrong });
    const headCommit = commit([commit([base], removed)], WORK);
    const squash = commit([base], { ...WORK, ...removed });
    const tip = commit([squash], { 'other.txt': 'x\n' });
    expect(await readAt(tip, { headCommit })).toMatchObject({ state: 'integrated', tip });
  });

  it('is not confirmed when an attribute outside the commits says so', async () => {
    const path = join(work, '.git/info/attributes');
    await mkdir(join(work, '.git/info'), { recursive: true });
    await writeFile(path, `${LOG} merge=union\n`);
    try {
      expect(await readWithout({}, {})).toEqual(not('unknown'));
      // No file of this work has it.
      const squash = commit([start], WORK);
      expect(await readAt(squash)).toEqual(integrated(squash));
    } finally {
      await rm(path);
    }
  });
});
