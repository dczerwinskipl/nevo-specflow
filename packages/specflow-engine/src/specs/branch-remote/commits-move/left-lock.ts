import { gitLocks } from '../../../version-control/git/ref-locks';
import { keptMainRef } from '../level';
import type { CommitsMove } from './record';

/**
 * A lock file that Git left when it was stopped. No Git command that needs it runs until somebody deletes
 * it. SpecFlow does not: a slow Git command has one as well, and nothing tells the two apart for certain.
 */
export interface LeftLock {
  readonly reason: 'git-lock';
  /** Relative to the Git folder of the repository: `index.lock`, `packed-refs.lock`. */
  readonly file: string;
}

/** As long as a move waits for the lock of another Git command. */
const LEFT_AFTER_MS = 10_000;

/** The first old lock of the ones that `move` takes in the checkout `root`. */
export async function leftLockIn(root: string, move: CommitsMove): Promise<LeftLock | undefined> {
  const found = await lockIn(root, move);

  return found?.reason === 'git-lock' ? found : undefined;
}

/** {@link leftLockIn}, or `busy` for a lock that is there and not old. */
export async function lockIn(
  root: string,
  { branch, name, from }: CommitsMove,
): Promise<LeftLock | { readonly reason: 'busy' } | undefined> {
  const refs = [`refs/heads/${branch}`, `refs/heads/${name}`, keptMainRef(from)];
  const locks = await gitLocks(root, refs);
  const left = locks.find(({ ageMs }) => ageMs >= LEFT_AFTER_MS);
  if (left !== undefined) {
    return { reason: 'git-lock', file: left.file };
  }

  return locks.length > 0 ? { reason: 'busy' } : undefined;
}
