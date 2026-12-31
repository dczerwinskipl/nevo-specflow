import { gitLocks } from '../../../version-control/git/ref-locks';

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

/** The first old lock of the ones that a move of `branch` in the checkout `root` takes. */
export async function leftLockIn(root: string, branch: string): Promise<LeftLock | undefined> {
  const left = (await gitLocks(root, branch)).find(({ ageMs }) => ageMs >= LEFT_AFTER_MS);

  return left && { reason: 'git-lock', file: left.file };
}
