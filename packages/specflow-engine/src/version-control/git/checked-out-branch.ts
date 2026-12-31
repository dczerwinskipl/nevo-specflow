import { GitCapabilityError } from '../../git/errors';
import { executeGitMutation } from '../../git/mutation';
import { executeGit, type GitCommandResult } from '../../git/process';
import { refCommit } from './ref-commit';
import {
  isGitLockContention,
  isGitLockFileHeld,
  REF_LOCK_CONTENDED,
  retryOnGitLockContention,
} from './ref-locks';

/** Killing Git leaves a half-written checkout, so it gets the time a large one needs. */
export const CHECKOUT_TIMEOUT_MS = 5 * 60_000;

/**
 * Without it Git replaces an ignored file that the new commit tracks. `git reset --keep` and
 * `git read-tree -m -u` have no such option, so neither may move a checkout.
 */
export const KEEP_IGNORED_FILES = '--no-overwrite-ignore';

const REFLOG = 'nevo: level with the remote';

/** How many files a refusal names. */
const FILES_NAMED = 50;

/**
 * Git did not move the checkout, because it would have replaced files there: ignored ones, or ones it
 * was told not to compare (`--assume-unchanged`, `--skip-worktree`). Nothing changed.
 */
export class FilesInTheWayError extends GitCapabilityError {
  /** Relative to the checkout, at most 50 of `count`; a folder stands for the files in it. */
  readonly paths: readonly string[];
  readonly count: number;

  constructor(paths: readonly string[]) {
    super('GIT_OPERATION_FAILED', 'Git would have to overwrite files of the checkout.');
    this.paths = paths.slice(0, FILES_NAMED);
    this.count = paths.length;
  }
}

/** Whether the index and the files of the checkout are exactly those of `commit` (tracked paths). */
export async function checkoutMatches(root: string, commit: string): Promise<boolean> {
  const [files, index] = await Promise.all([
    executeGit(root, ['diff', '--quiet', '--no-ext-diff', commit, '--']),
    executeGit(root, ['diff', '--cached', '--quiet', '--no-ext-diff', commit, '--']),
  ]);

  return files.exitCode === 0 && index.exitCode === 0;
}

/**
 * The error of a Git command that did not move the checkout from `commit`: a refusal when it proves
 * to be there as before, `GIT_OPERATION_UNCERTAIN` otherwise.
 */
export async function checkoutFailure(
  root: string,
  commit: string,
  { stderr }: GitCommandResult,
): Promise<GitCapabilityError> {
  if ((await refCommit(root, 'HEAD')) === commit && (await checkoutMatches(root, commit))) {
    // Git names the files on lines of their own that start with a tab, in every language.
    const paths = stderr
      .split(/\r?\n/u)
      .filter((line) => line.startsWith('\t'))
      .map((line) => line.slice(1));
    if (paths.length > 0) {
      return new FilesInTheWayError(paths);
    }

    if (isGitLockContention(stderr)) {
      return new GitCapabilityError(
        'GIT_OPERATION_FAILED',
        'Another Git process holds the checkout. Nothing was changed.',
        REF_LOCK_CONTENDED,
      );
    }
  }

  return new GitCapabilityError(
    'GIT_OPERATION_UNCERTAIN',
    'Git reported a failure while it moved the checkout; look at it before another try.',
  );
}

export interface CheckedOutBranchMove {
  readonly root: string;
  /** The short name of the branch that is checked out at `root`. */
  readonly branch: string;
  readonly from: string;
  readonly to: string;
}

/**
 * Moves the checked-out branch to a commit that need not come after `from`, with its files. The caller
 * has proved that nothing is lost with the commits of `from`, and has the checkout to itself. `false`:
 * the branch got another commit meanwhile and stays with it.
 *
 * The files go first, with HEAD detached, then the branch by compare-and-swap, then HEAD goes back on
 * it. A stop in between leaves a clean checkout on `to`, and {@link finishBranchMove} does the rest.
 * `git checkout -B` would do it in one step and drop a commit made since `from` was read.
 */
export async function moveCheckedOutBranch(move: CheckedOutBranchMove): Promise<boolean> {
  const { root, from, to } = move;
  const result = await switchTo(root, ['--detach', to]);
  if (result.exitCode !== 0) {
    throw await checkoutFailure(root, from, result);
  }

  return finishBranchMove(move);
}

/** The rest of a {@link moveCheckedOutBranch} that stopped with HEAD detached on `to`. */
export async function finishBranchMove(move: CheckedOutBranchMove): Promise<boolean> {
  const { root, branch, from, to } = move;
  const ref = 'refs/heads/' + branch;
  // With HEAD on the branch again, moving the branch would leave the files of `from` as changes.
  if (!(await isDetachedAt(root, to))) {
    return false;
  }

  await retryOnGitLockContention(
    () =>
      executeGitMutation(root, ['update-ref', '-m', REFLOG, ref, to, from], {
        outlivesSpecFlow: true,
      }),
    { isContention: isGitLockFileHeld },
  );
  // What the branch is now decides, also when it was moved before the stop.
  const isMoved = (await refCommit(root, ref)) === to;
  // A commit made here meanwhile is on no branch: leaving it would lose it.
  if (!(await isDetachedAt(root, to))) {
    return false;
  }

  if (!isMoved) {
    const back = await switchTo(root, [branch]);
    if (back.exitCode !== 0) {
      throw await checkoutFailure(root, to, back);
    }

    return false;
  }

  const attached = await retryOnGitLockContention(() =>
    executeGitMutation(root, ['symbolic-ref', '-m', REFLOG, 'HEAD', ref], {
      outlivesSpecFlow: true,
    }),
  );
  if (attached.exitCode !== 0) {
    throw new GitCapabilityError(
      'GIT_OPERATION_UNCERTAIN',
      `The checkout has the files of ${branch}, and Git could not put it on the branch.`,
    );
  }

  return true;
}

/** Whether the checkout is on no branch, but on `commit`. */
export async function isDetachedAt(root: string, commit: string): Promise<boolean> {
  const branch = await executeGit(root, ['symbolic-ref', '--quiet', 'HEAD']);

  return branch.exitCode === 1 && (await refCommit(root, 'HEAD')) === commit;
}

/** Safe to repeat: files that are already those of the new commit are no obstacle to Git. */
const switchTo = (root: string, target: readonly string[]): Promise<GitCommandResult> =>
  retryOnGitLockContention(() =>
    executeGitMutation(
      root,
      ['checkout', '--quiet', '--no-guess', KEEP_IGNORED_FILES, ...target, '--'],
      { timeoutMs: CHECKOUT_TIMEOUT_MS, outlivesSpecFlow: true },
    ),
  );
