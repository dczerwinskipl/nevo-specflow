// Real Git, small repositories.
import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, realpath, rename, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { askGitOnce } from '../../git/ask-once';
import { ClientLeftError, ClientRead, runClientRead } from '../../git/client-read';
import { executeGit } from '../../git/process';
import { askFixed, FIXED_ANSWERS_MAX } from './fixed-answers';
import { refCommit as refCommitNow } from './ref-commit';

vi.mock('../../git/process', async (original) => {
  const actual = await original<typeof import('../../git/process')>();

  return { ...actual, executeGit: vi.fn(actual.executeGit) };
});
const asked = vi.mocked(executeGit);

let home = '';
let root = '';
const gitIn = (cwd: string, ...args: string[]) =>
  execFileSync('git', args, { cwd, encoding: 'utf8', windowsHide: true }).trim();
const git = (...args: string[]) => gitIn(root, ...args);

/** The same content and dates give the same ids, in each repository. */
async function repository(name: string, message = 'first'): Promise<string> {
  const at = join(home, name);
  await mkdir(at);
  gitIn(at, 'init', '-q', '-b', 'main');
  gitIn(at, 'config', 'user.name', 'Test');
  gitIn(at, 'config', 'user.email', 'test@example.invalid');
  gitIn(at, 'config', 'gc.auto', '0');
  gitIn(at, 'config', 'maintenance.auto', 'false');
  const date = '2026-01-01T00:00:00Z';
  execFileSync('git', ['commit', '-q', '--allow-empty', '-m', message], {
    cwd: at,
    env: { ...process.env, GIT_AUTHOR_DATE: date, GIT_COMMITTER_DATE: date },
    windowsHide: true,
  });

  return at;
}

const commit = (message: string): string => {
  git('commit', '-q', '--allow-empty', '-m', message);

  return git('rev-parse', 'HEAD');
};

const refCommit = (at: string, ref: string) => askGitOnce(() => refCommitNow(at, ref));

const askCount = (revision: string, at = root) =>
  askFixed(at, {
    args: ['rev-list', '--count', revision],
    revisions: [revision],
    isAnswer: ({ exitCode }) => exitCode === 0,
  });

/** How many commits are behind `revision`, each time in a read of its own. */
const countOf = async (revision: string, at = root): Promise<string> =>
  (await askGitOnce(() => askCount(revision, at))).stdout.trim();

/** What `ask` answers, and how many times it started Git. */
async function starts<T>(ask: () => Promise<T>): Promise<readonly [T, number]> {
  const before = asked.mock.calls.length;
  const answer = await ask();

  return [answer, asked.mock.calls.length - before];
}

beforeEach(async () => {
  home = await realpath(await mkdtemp(join(tmpdir(), 'git-fixed-answers-')));
  root = await repository('one');
});

afterEach(async () => {
  await rm(home, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
});

it('asks about fixed commits once, and about HEAD, a branch or a short id each time', async () => {
  const id = commit('second');
  expect(await starts(() => countOf(id))).toEqual(['2', 1]);
  expect(await starts(() => countOf(id))).toEqual(['2', 0]);
  expect(await starts(() => countOf(`${id}^`))).toEqual(['1', 1]);
  expect(await starts(() => refCommit(root, id))).toEqual([id, 1]);
  expect(await starts(() => refCommit(root, id))).toEqual([id, 0]);
  // A worktree has the same commits.
  const work = join(home, 'work');
  git('worktree', 'add', '-q', '--detach', work);
  expect(await starts(() => countOf(id, work))).toEqual(['2', 0]);

  for (const moving of ['HEAD', 'main', 'refs/heads/main']) {
    expect(await refCommit(root, moving)).toBe(git('rev-parse', 'HEAD'));
    commit(`after ${moving}`);
    expect(await refCommit(root, moving)).toBe(git('rev-parse', 'HEAD'));
  }

  expect((await starts(() => countOf(id.slice(0, 12))))[1]).toBe(1);
  expect((await starts(() => countOf(id.slice(0, 12))))[1]).toBe(1);
});

it('neither gives an operation a kept answer nor keeps one of it', async () => {
  const id = commit('second');
  expect(await starts(() => askCount(id))).toMatchObject([{ stdout: '2\n' }, 1]);
  expect((await starts(() => countOf(id)))[1]).toBe(1);
  expect((await starts(() => countOf(id)))[1]).toBe(0);
  expect((await starts(() => askCount(id)))[1]).toBe(1);
});

it('never keeps that a commit is missing, and finds it after a fetch', async () => {
  const other = await repository('two', 'another first');
  const id = gitIn(other, 'rev-parse', 'HEAD');
  expect(await starts(() => refCommit(root, id))).toEqual([undefined, 1]);
  expect(await starts(() => refCommit(root, id))).toEqual([undefined, 1]);
  git('fetch', '-q', other, 'main');
  expect(await starts(() => refCommit(root, id))).toEqual([id, 1]);
  expect(await starts(() => refCommit(root, id))).toEqual([id, 0]);
});

it('makes no path of a commit that is not a full id', async () => {
  await writeFile(join(root, 'outside'), '');
  const id = git('rev-parse', 'HEAD');
  const present = '../../outside';
  const ask = () =>
    askGitOnce(() =>
      askFixed(root, {
        args: ['rev-parse', '--verify', id],
        revisions: [id],
        isAnswer: () => true,
        present,
      }),
    );
  await ask();
  // Found in place of an object, the file would have the answer kept.
  expect((await starts(ask))[1]).toBe(1);
});

it('sees that Git removed a commit, loose or from a pack', async () => {
  const [loose, packed] = [commit('loose'), commit('packed')];
  git('reset', '-q', '--hard', `${loose}^`);
  expect(await refCommit(root, loose)).toBe(loose);
  git('tag', 'keep', packed);
  git('repack', '-q', '-a', '-d');
  expect(await starts(() => refCommit(root, packed))).toEqual([packed, 1]);
  expect(await starts(() => refCommit(root, packed))).toEqual([packed, 0]);

  git('tag', '-d', 'keep');
  git('reflog', 'expire', '--expire=now', '--all');
  git('update-ref', '-d', 'ORIG_HEAD');
  git('gc', '-q', '--prune=now');
  expect(await refCommit(root, packed)).toBeUndefined();
  expect(await refCommit(root, loose)).toBeUndefined();
});

it('keeps nothing in a repository whose commits can answer differently', async () => {
  const first = git('rev-parse', 'HEAD');
  const id = commit('second');
  const askTwice = async (at = root) => {
    const [, once] = await starts(() => countOf(id, at));
    const [answer, twice] = await starts(() => countOf(id, at));

    return [answer, once + twice];
  };

  expect(await askTwice()).toEqual(['2', 1]);

  // `git replace`: another commit stands for this one, now and after its ref is packed.
  git('replace', '--graft', id);
  expect(await askTwice()).toEqual(['1', 2]);
  git('pack-refs', '--all');
  expect(await askTwice()).toEqual(['1', 2]);
  git('replace', '-d', id);
  expect((await askTwice())[0]).toBe('2');

  const grafts = join(root, '.git', 'info', 'grafts');
  await writeFile(grafts, `${id}\n`);
  expect(await askTwice()).toEqual(['1', 2]);
  await rm(grafts);
  expect((await askTwice())[0]).toBe('2');

  const shallow = join(home, 'shallow');
  gitIn(home, 'clone', '-q', '--depth=1', `file://${root.replaceAll('\\', '/')}`, shallow);
  expect(await askTwice(shallow)).toEqual(['1', 2]);
  gitIn(shallow, 'fetch', '-q', '--unshallow');
  expect((await askTwice(shallow))[0]).toBe('2');
  expect(await countOf(first, shallow)).toBe('1');
});

it('gives no answer of one repository to another, nor to one put at the same path', async () => {
  const id = git('rev-parse', 'HEAD');
  const second = await repository('two');
  expect(gitIn(second, 'rev-parse', 'HEAD')).toBe(id);
  expect((await starts(() => countOf(id)))[1]).toBe(1);
  expect((await starts(() => countOf(id, second)))[1]).toBe(1);

  // The Git folder of this checkout is elsewhere, so only its identity tells that it was replaced.
  const linked = await repository('linked');
  const separate = join(home, 'separate');
  gitIn(linked, 'init', '-q', '--separate-git-dir', separate);
  expect(await starts(() => refCommit(linked, id))).toEqual([id, 1]);
  expect((await starts(() => countOf(id, linked)))[1]).toBe(1);
  expect((await starts(() => countOf(id, linked)))[1]).toBe(0);
  await rename(separate, join(home, 'gone'));
  await rename(join(await repository('three', 'something else'), '.git'), separate);
  expect(await starts(() => refCommit(linked, id))).toEqual([undefined, 1]);
  expect((await starts(() => countOf(id, linked)))[1]).toBe(1);

  // Where the folder is in the checkout, no Git runs any more, and a kept answer is not given either.
  await rename(join(second, '.git'), join(home, 'gone-too'));
  await rename(join(await repository('four'), '.git'), join(second, '.git'));
  await expect(countOf(id, second)).rejects.toMatchObject({ code: 'PROJECT_HOME_MISMATCH' });
});

it('keeps nothing of a read that was left, and gives it nothing', async () => {
  const id = git('rev-parse', 'HEAD');
  const read = new ClientRead();
  const reading = runClientRead(read, () => countOf(id)).catch((error: unknown) => error);
  await vi.waitUntil(() => read.git.running === 1, { interval: 1 });
  read.leave();
  expect(await reading).toBeInstanceOf(ClientLeftError);

  expect(await starts(() => countOf(id))).toEqual(['1', 1]);
  await expect(runClientRead(read, () => countOf(id))).rejects.toBeInstanceOf(ClientLeftError);
});

it('keeps only so many, and drops the one not used for longest', async () => {
  asked.mockImplementation(() => Promise.resolve({ stdout: '1', stderr: '', exitCode: 0 }));
  const id = git('rev-parse', 'HEAD');
  const ask = (number: number) =>
    askGitOnce(() =>
      askFixed(root, {
        args: ['ask', String(number)],
        revisions: [id],
        isAnswer: () => true,
      }),
    );
  await ask(1);
  await ask(2);
  await ask(1);
  await Promise.all(Array.from({ length: FIXED_ANSWERS_MAX - 1 }, (_, index) => ask(index + 3)));
  expect((await starts(() => ask(1)))[1]).toBe(0);
  expect((await starts(() => ask(2)))[1]).toBe(1);
}, 30_000);
