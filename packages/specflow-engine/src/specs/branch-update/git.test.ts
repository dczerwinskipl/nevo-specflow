// Real Git: what it answers while a fetch has brought a commit and not yet its history.
import { execFileSync, spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { mkdtemp, realpath, rename, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { askGitOnce, outsideOfRead } from '../../git/ask-once';
import { refCommit } from '../../version-control/git/ref-commit';
import { aheadBehind, isAncestor, mergeBases, readFixed } from './git';

let home = '';
let root = '';
const gitIn = (cwd: string, ...args: string[]) =>
  execFileSync('git', args, { cwd, encoding: 'utf8', windowsHide: true }).trim();
const git = (...args: string[]) => gitIn(root, ...args);

function commit(cwd: string, message: string): string {
  gitIn(cwd, 'commit', '-q', '--allow-empty', '-m', message);

  return gitIn(cwd, 'rev-parse', 'HEAD');
}

beforeEach(async () => {
  home = await realpath(await mkdtemp(join(tmpdir(), 'git-half-fetched-')));
  root = join(home, 'work');
  gitIn(home, 'init', '-q', '-b', 'main', root);
  for (const [key, value] of [
    ['user.name', 'Test'],
    ['user.email', 'test@example.invalid'],
    ['gc.auto', '0'],
    ['maintenance.auto', 'false'],
  ] as const) {
    git('config', key, value);
  }
});

afterEach(async () => {
  await rm(home, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
});

/** What a read says of two commits; Git since 2.45 rejects what it cannot know. */
const factsOf = (older: string, newer: string) =>
  askGitOnce(async () => {
    const failed = () => 'failed';

    return {
      commit: await refCommit(root, newer),
      parent: await refCommit(root, `${newer}^`),
      isAncestor: await isAncestor(root, older, newer).catch(failed),
      bases: await mergeBases(root, older, newer).catch(failed),
      sides: await aheadBehind(root, older, newer).catch(failed),
      count: await readFixed(root, ['rev-list', '--count', newer], [newer]).catch(failed),
      // Exit 0 and nothing on stderr, also when the history of the one after `^` is not here.
      left: await readFixed(
        root,
        ['rev-list', '--count', older, `^${newer}`],
        [older, newer],
        [newer],
      ).catch(failed),
    };
  });

const whole = (older: string, newer: string, parent: string, behind: number) => ({
  commit: newer,
  parent,
  isAncestor: true,
  bases: [older],
  sides: { ahead: 0, behind },
  count: String(behind + 1) + '\n',
  left: '0\n',
});

it('keeps nothing it was told while a part of the history was missing', async () => {
  const [older, between, parent, newer] = ['first', 'second', 'third', 'fourth'].map((message) =>
    commit(root, message),
  ) as [string, string, string, string];
  const object = join(root, '.git', 'objects', between.slice(0, 2), between.slice(2));
  await rename(object, join(home, 'away'));

  const missing = await factsOf(older, newer);
  expect(missing).toMatchObject({ commit: newer, parent, left: '1\n' });
  expect(missing.isAncestor).not.toBe(true);
  expect(missing.bases).not.toEqual([older]);

  await rename(join(home, 'away'), object);
  expect(await factsOf(older, newer)).toEqual(whole(older, newer, parent, 3));
});

it('does not keep its own answer from before another read found the history whole', async () => {
  const [older, between, newer] = ['first', 'second', 'third'].map((message) =>
    commit(root, message),
  ) as [string, string, string];
  const object = join(root, '.git', 'objects', between.slice(0, 2), between.slice(2));
  const left = () =>
    readFixed(root, ['rev-list', '--count', older, `^${newer}`], [older, newer], [newer]);
  const count = () => readFixed(root, ['rev-list', '--count', newer], [newer]);

  await askGitOnce(async () => {
    await rename(object, join(home, 'away'));
    expect(await left()).toBe('1\n');
    await rename(join(home, 'away'), object);
    expect(await outsideOfRead(() => askGitOnce(count))).toBe('3\n');
    expect(await left()).toBe('0\n');
  });
  expect(await askGitOnce(left)).toBe('0\n');
});

it('answers rightly after a fetch that was read in the middle of it', async () => {
  const older = commit(root, 'first');
  const remote = join(home, 'remote');
  gitIn(
    home,
    'clone',
    '-q',
    '-c',
    'user.name=T',
    '-c',
    'user.email=t@example.invalid',
    root,
    remote,
  );
  // Too large for one packet of the protocol, and Git sends the newest first.
  const commits = Array.from({ length: 8 }, () => {
    execFileSync('git', ['commit', '-q', '--allow-empty', '-F', '-'], {
      cwd: remote,
      input: randomBytes(24_000).toString('hex'),
      windowsHide: true,
    });

    return gitIn(remote, 'rev-parse', 'HEAD');
  });
  const [parent, newer] = commits.slice(-2) as [string, string];
  const go = join(home, 'go');
  const slow = join(home, 'slow-upload-pack.cjs');
  await writeFile(
    slow,
    `const { existsSync } = require('node:fs');
const git = require('node:child_process').spawn('git', ['upload-pack', process.argv[2]], { stdio: ['inherit', 'pipe', 'inherit'] });
let sent = 0;
git.stdout.on('data', (data) => {
  process.stdout.write(data);
  sent += data.length;
  if (sent > 100000 && !existsSync(${JSON.stringify(go)})) {
    git.stdout.pause();
    const timer = setInterval(() => existsSync(${JSON.stringify(go)}) && (clearInterval(timer), git.stdout.resume()), 10);
  }
});`,
  );
  const quoted = (path: string) => `"${path.replaceAll('\\', '/')}"`;
  const fetching = spawn(
    'git',
    ['fetch', '-q', '--upload-pack', `${quoted(process.execPath)} ${quoted(slow)}`, remote, 'main'],
    { cwd: root, stdio: 'ignore', windowsHide: true },
  );
  const ended = once(fetching, 'exit');
  try {
    await vi.waitUntil(() => refCommit(root, newer), { timeout: 20_000, interval: 20 });
    expect((await factsOf(older, newer)).isAncestor).not.toBe(true);
  } finally {
    await writeFile(go, '');
  }

  expect(await ended).toEqual([0, null]);
  expect(await factsOf(older, newer)).toEqual(whole(older, newer, parent, 8));
}, 60_000);
