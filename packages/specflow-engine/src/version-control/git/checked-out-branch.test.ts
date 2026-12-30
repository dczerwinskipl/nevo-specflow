// Real Git, one small repository per case: moving a checked-out branch never replaces a file that Git
// does not show as a change, forward or not, and leaves everything as it was when it refuses.
import { execFileSync } from 'node:child_process';
import { appendFile, mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import {
  FilesInTheWayError,
  finishBranchMove,
  isDetachedAt,
  moveCheckedOutBranch,
} from './checked-out-branch';
import { publishGitFastForward } from './integration';

let root = '';
afterEach(async () => {
  if (root) {
    await rm(root, { recursive: true, force: true, maxRetries: 6, retryDelay: 100 });
  }
});

const git = (...args: string[]) =>
  execFileSync('git', args, { cwd: root, encoding: 'utf8', stdio: 'pipe' }).trim();
const head = () => git('rev-parse', 'HEAD');
const write = async (path: string, content: string) => {
  await mkdir(dirname(join(root, path)), { recursive: true });
  await writeFile(join(root, path), content);
};

/** `main` is checked out on `from`; `to` has the `arriving` file, with or without `from` before it. */
async function repository(arriving: string, forward: boolean) {
  root = await realpath(await mkdtemp(join(tmpdir(), 'checked-out-branch-')));
  git('init', '-q', '-b', 'main');
  await appendFile(
    join(root, '.git', 'config'),
    '[user]\n\tname = Test\n\temail = test@example.invalid\n[core]\n\tautocrlf = false\n',
  );
  await write('tracked.txt', 'one\n');
  git('add', '.');
  git('commit', '-q', '-m', 'one');
  git('checkout', '-q', '-b', 'remote');
  await write(arriving, 'theirs\n');
  git('add', '.');
  git('commit', '-q', '-m', 'theirs');
  const to = head();
  git('checkout', '-q', 'main');
  if (!forward) {
    git('commit', '-q', '--allow-empty', '-m', 'own');
  }

  await write('.git/info/exclude', '*\n');

  return { from: head(), to };
}

async function move(from: string, to: string, forward: boolean): Promise<boolean> {
  if (!forward) {
    return moveCheckedOutBranch({ root, branch: 'main', from, to });
  }

  const hooks = join(root, '.git', 'no-hooks');
  await mkdir(hooks, { recursive: true });
  await publishGitFastForward({
    root,
    expectedTargetCommit: from,
    expectedTargetBranch: 'main',
    disabledHooksDirectory: hooks,
    sourceCommit: to,
  });

  return true;
}

describe.each([
  ['forward', true],
  ['to a commit beside it', false],
])('a checked-out branch moved %s', (_name, forward) => {
  it.each<{
    readonly what: string;
    readonly mine: string;
    readonly arriving?: string;
    readonly named?: string;
    readonly flag?: string;
    readonly only?: readonly NodeJS.Platform[];
  }>([
    { what: 'an ignored file', mine: 'local.env' },
    { what: 'an ignored file with another name than ASCII', mine: 'dane/zażółć gęślą.txt' },
    {
      what: 'an ignored folder where a file comes',
      mine: 'cache/a.bin',
      arriving: 'cache',
      named: 'cache',
    },
    { what: 'an ignored file where a folder comes', mine: 'cache', arriving: 'cache/a.bin' },
    {
      what: 'an ignored file whose name differs only in case',
      mine: 'notes.txt',
      arriving: 'Notes.txt',
      named: 'Notes.txt',
      only: ['win32', 'darwin'],
    },
    { what: 'a change Git was told to overlook', mine: 'tracked.txt', flag: '--assume-unchanged' },
    { what: 'a file Git was told to skip', mine: 'tracked.txt', flag: '--skip-worktree' },
  ])('keeps $what', async ({ mine, arriving = mine, named = mine, flag, only }) => {
    if (only?.includes(process.platform) === false) {
      return;
    }

    const { from, to } = await repository(arriving, forward);
    if (flag !== undefined) {
      git('update-index', flag, mine);
    }

    await write(mine, 'mine\n');
    // Git shows none of them, so no check for changes finds them.
    expect(git('status', '--porcelain')).toBe('');

    await expect(move(from, to, forward)).rejects.toMatchObject({
      code: 'GIT_OPERATION_FAILED',
      paths: [named],
    });

    expect(await readFile(join(root, mine), 'utf8')).toBe('mine\n');
    expect(git('symbolic-ref', 'HEAD')).toBe('refs/heads/main');
    expect(head()).toBe(from);
    expect(git('status', '--porcelain')).toBe('');
  });

  it('is on the commit with its files and stays checked out', async () => {
    const { from, to } = await repository('new.txt', forward);
    await write('other.env', 'mine\n');

    expect(await move(from, to, forward)).toBe(true);

    expect(git('symbolic-ref', 'HEAD')).toBe('refs/heads/main');
    expect(git('rev-parse', 'main')).toBe(to);
    expect(await readFile(join(root, 'new.txt'), 'utf8')).toBe('theirs\n');
    expect(await readFile(join(root, 'other.env'), 'utf8')).toBe('mine\n');
    expect(git('status', '--porcelain')).toBe('');
  });
});

describe('a move that stopped with HEAD detached', () => {
  /** The files are those of `to`; the branch is still where it was. */
  const stopped = async () => {
    const commits = await repository('new.txt', false);
    git('checkout', '-q', '--detach', commits.to);

    return { ...commits, branch: 'main', root };
  };

  it.each([
    ['before the branch moved', false],
    ['after the branch moved', true],
  ])('is finished: %s', async (_name, isMoved) => {
    const move = await stopped();
    if (isMoved) {
      git('update-ref', 'refs/heads/main', move.to);
    }

    expect(await finishBranchMove(move)).toBe(true);
    expect(git('symbolic-ref', 'HEAD')).toBe('refs/heads/main');
    expect(git('rev-parse', 'main')).toBe(move.to);
    expect(git('status', '--porcelain')).toBe('');
  });

  it('goes back to the branch when it got another commit', async () => {
    const move = await stopped();
    const own = git('commit-tree', `${move.from}^{tree}`, '-p', move.from, '-m', 'own');
    git('update-ref', 'refs/heads/main', own);

    expect(await finishBranchMove(move)).toBe(false);
    expect(git('symbolic-ref', 'HEAD')).toBe('refs/heads/main');
    expect(head()).toBe(own);
    expect(git('status', '--porcelain')).toBe('');
  });

  it('does not leave a commit made there meanwhile', async () => {
    const move = await stopped();
    git('commit', '-q', '--allow-empty', '-m', 'made here');
    const own = head();

    expect(await finishBranchMove(move)).toBe(false);
    expect(await isDetachedAt(root, own)).toBe(true);
    expect(git('rev-parse', 'main')).toBe(move.from);
  });
});

it('names 50 files in the way and counts all of them', () => {
  const error = new FilesInTheWayError(Array.from({ length: 60 }, (_, at) => `${at}.txt`));

  expect([error.paths.length, error.count]).toEqual([50, 60]);
});
