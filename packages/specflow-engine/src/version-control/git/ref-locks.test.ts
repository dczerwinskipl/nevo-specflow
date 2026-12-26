// Real Git, one small repository per case: another process's ref lock (an agent's Git in another
// worktree, ADR 0028) delays the Engine's fast-forward instead of leaving it half done.
import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, expect, it } from 'vitest';

import { publishGitFastForward } from './integration';
import { awaitGitRefLocks, isGitLockFileHeld } from './ref-locks';

let root = '';
afterEach(async () => {
  if (root) {
    await rm(root, { recursive: true, force: true, maxRetries: 6, retryDelay: 100 });
  }
});

const git = (...args: string[]) =>
  execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trim();

/** `main` at a commit, `source` one commit ahead; `main` checked out and clean. */
async function repository() {
  root = await realpath(await mkdtemp(join(tmpdir(), 'ref-locks-')));
  git('init', '-q', '-b', 'main');
  git('config', 'user.name', 'Test');
  git('config', 'user.email', 'test@example.invalid');
  await writeFile(join(root, 'a.txt'), 'one\n');
  git('add', '.');
  git('commit', '-q', '-m', 'one');
  const target = git('rev-parse', 'HEAD');
  git('checkout', '-q', '-b', 'source');
  await writeFile(join(root, 'a.txt'), 'two\n');
  git('commit', '-q', '-am', 'two');
  const source = git('rev-parse', 'HEAD');
  git('checkout', '-q', 'main');
  const hooks = join(root, '.git', 'no-hooks');
  await mkdir(hooks, { recursive: true });

  return { target, source, hooks, lock: join(root, '.git', 'refs', 'heads', 'main.lock') };
}

it('moves the branch once another process releases its ref lock', async () => {
  const { target, source, hooks, lock } = await repository();
  await writeFile(lock, '');
  // The other process lets go a moment after Git refused the ref update.
  const release = setTimeout(() => void rm(lock, { force: true }), 400);

  await publishGitFastForward({
    root,
    expectedTargetCommit: target,
    expectedTargetBranch: 'main',
    disabledHooksDirectory: hooks,
    sourceCommit: source,
  });
  clearTimeout(release);

  expect(git('rev-parse', 'refs/heads/main')).toBe(source);
  expect(git('status', '--porcelain')).toBe('');
}, 60_000);

it('tells a held lock file from a ref that moved', async () => {
  const { target, source, lock } = await repository();
  const refusal = () => {
    try {
      git('update-ref', 'refs/heads/main', source, source);
    } catch (error) {
      return (error as { stderr: string }).stderr;
    }

    return '';
  };

  expect(refusal()).toContain(`is at ${target} but expected`);
  expect(isGitLockFileHeld(refusal())).toBe(false);
  await writeFile(lock, '');
  expect(isGitLockFileHeld(refusal())).toBe(true);
}, 60_000);

it('waits for the locks a publication needs, and says which one when it runs out', async () => {
  const { lock } = await repository();
  const packed = join(root, '.git', 'packed-refs.lock');
  await writeFile(packed, '');
  setTimeout(() => void rm(packed, { force: true }), 200);
  await expect(awaitGitRefLocks(root, 'main', { timeoutMs: 5000 })).resolves.toBeUndefined();

  await writeFile(lock, '');
  await expect(awaitGitRefLocks(root, 'main', { timeoutMs: 300 })).rejects.toMatchObject({
    code: 'GIT_OPERATION_FAILED',
    reason: 'ref-lock-contended',
    message: expect.stringContaining('main.lock') as string,
  });
}, 60_000);
