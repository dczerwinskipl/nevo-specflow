import { lstat } from 'node:fs/promises';
import { relative, resolve } from 'node:path';

import { GitCapabilityError } from '../../git/errors';
import { executeGit } from '../../git/process';

/**
 * Ref-lock contention between the Engine and another Git process of the same repository (an agent
 * in another worktree, ADR 0028): the lock files a fast-forward publication of `branch` in the
 * checkout `root` needs. Git creates a `<name>.lock` exclusively and refuses with "Unable to create
 * '...lock': File exists" while another process holds it; the refusal changes nothing.
 */
export interface RefLockWaitOptions {
  /** How long to wait for the locks to go away (default 10 s). */
  readonly timeoutMs?: number;
  /** First poll interval; doubles up to 1 s (default 50 ms). */
  readonly intervalMs?: number;
}

/** `GitCapabilityError.reason` while another Git process holds a lock; nothing has changed. */
export const REF_LOCK_CONTENDED = 'ref-lock-contended';

const LOCK_REFUSAL = /Unable to create '([^']+\.lock)': File exists|cannot lock ref/iu;

/**
 * Whether another process holds the lock file. Unlike {@link isGitLockContention} it leaves out a
 * compare-and-swap that lost ("cannot lock ref … is at X but expected Y"): it can never succeed.
 */
export const isGitLockFileHeld = (stderr: string): boolean =>
  /Unable to create '[^']+\.lock': File exists/iu.test(stderr);

/** Whether Git's output says another process held a lock it needed. */
export function isGitLockContention(stderr: string): boolean {
  return LOCK_REFUSAL.test(stderr);
}

/** When the lock file was written; `undefined`: it is not there. */
async function lockedAt(path: string): Promise<number | undefined> {
  try {
    return (await lstat(path)).mtimeMs;
  } catch {
    return undefined;
  }
}

const sleep = (ms: number) => new Promise((done) => setTimeout(done, ms));

/** The lock files of the checkout's index and HEAD, of `refs` (full names) and of `packed-refs`. */
async function lockPaths(
  root: string,
  refs: readonly string[],
): Promise<{ readonly common: string; readonly paths: readonly string[] }> {
  const dirs = await executeGit(root, ['rev-parse', '--git-dir', '--git-common-dir']);
  const [gitDir, commonDir] = dirs.stdout.trim().split(/\r?\n/u);
  if (dirs.exitCode !== 0 || !gitDir || !commonDir) {
    throw new GitCapabilityError('GIT_OPERATION_FAILED', 'Cannot locate the checkout Git dirs.');
  }

  const own = resolve(root, gitDir);
  const common = resolve(root, commonDir);

  return {
    common,
    paths: [
      resolve(own, 'index.lock'),
      resolve(own, 'HEAD.lock'),
      ...refs.map((ref) => resolve(common, ...ref.split('/')) + '.lock'),
      resolve(common, 'packed-refs.lock'),
    ],
  };
}

export interface GitLock {
  /** Relative to the Git folder of the repository, with `/`: `index.lock`, `worktrees/a/index.lock`. */
  readonly file: string;
  readonly ageMs: number;
}

/** The locks there are now of the ones that a move of `refs` (full names) in the checkout `root` takes. */
export async function gitLocks(root: string, refs: readonly string[]): Promise<readonly GitLock[]> {
  const { common, paths } = await lockPaths(root, refs);
  const now = Date.now();
  const found = await Promise.all(
    paths.map(async (path) => {
      const at = await lockedAt(path);

      return at === undefined
        ? []
        : [{ file: relative(common, path).replaceAll('\\', '/'), ageMs: now - at }];
    }),
  );

  return found.flat();
}

/**
 * Waits, bounded, until no other Git process holds a lock the fast-forward of `branch` in `root`
 * takes. Runs before the publication intent is recorded: when the wait runs out it throws
 * `GIT_OPERATION_FAILED` (reason `ref-lock-contended`) naming the lock, and nothing has changed, so
 * the caller can be retried.
 */
export async function awaitGitRefLocks(
  root: string,
  branch: string,
  options: RefLockWaitOptions = {},
): Promise<void> {
  const deadline = Date.now() + (options.timeoutMs ?? 10_000);
  let interval = options.intervalMs ?? 50;
  const { paths } = await lockPaths(root, ['refs/heads/' + branch]);
  for (;;) {
    const held: string[] = [];
    for (const path of paths) {
      if ((await lockedAt(path)) !== undefined) {
        held.push(path);
      }
    }

    if (held.length === 0) {
      return;
    }

    if (Date.now() >= deadline) {
      throw new GitCapabilityError(
        'GIT_OPERATION_FAILED',
        `Another Git process holds ${held.join(', ')} (for example an agent's Git command in ` +
          'another worktree). Nothing was changed; retry once it has finished.',
        REF_LOCK_CONTENDED,
      );
    }

    await sleep(interval);
    interval = Math.min(interval * 2, 1000);
  }
}

/**
 * Runs `attempt` again, bounded, while Git refuses it for a lock another process holds (a refusal
 * that changed nothing). Returns the last result: success, a different failure, or the contention
 * once `timeoutMs` ran out.
 */
export async function retryOnGitLockContention<
  T extends { readonly exitCode: number; readonly stderr: string },
>(
  attempt: () => Promise<T>,
  options: RefLockWaitOptions & { readonly isContention?: (stderr: string) => boolean } = {},
): Promise<T> {
  const isContention = options.isContention ?? isGitLockContention;
  const deadline = Date.now() + (options.timeoutMs ?? 10_000);
  let interval = options.intervalMs ?? 50;
  for (;;) {
    const result = await attempt();
    if (result.exitCode === 0 || !isContention(result.stderr) || Date.now() >= deadline) {
      return result;
    }

    await sleep(interval);
    interval = Math.min(interval * 2, 1000);
  }
}
