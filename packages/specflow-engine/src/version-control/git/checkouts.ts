import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

import { createLocalGitClient } from './client';
import { gitDirectoryOf } from './directory';
import { isCommitId } from './fixed-answers';
import { gitOperationIn } from './unfinished-operation';

/** A worktree of the repository, with the branch it needs also while HEAD is on none. */
export interface GitCheckout {
  readonly root: string;
  readonly head: string;
  /** The short name of the branch it is on, or of the one it rebases or bisects; absent: neither. */
  readonly branch?: string;
  /** HEAD is on no branch, also during a rebase or a bisect. */
  readonly detached: boolean;
  /** Git still lists it, and its folder is gone. */
  readonly missing: boolean;
  /** `git worktree lock`: Git keeps it, also without its folder, which can be on a drive that is away. */
  readonly locked: boolean;
  readonly rebasing: boolean;
}

const LOCAL = 'refs/heads/';

/** Whether two roots, each as Git or the registry has it, are the same folder. */
export const samePath = (left: string, right: string): boolean =>
  process.platform === 'win32' ? left.toLowerCase() === right.toLowerCase() : left === right;

/**
 * Every worktree of the repository of `root`. Git names no branch for one in the middle of a rebase or
 * a bisect, so that is read from its files: such a branch is in use, and moving it breaks the work.
 */
export async function readCheckouts(
  root: string,
  options?: { readonly coalesce?: boolean },
): Promise<readonly GitCheckout[]> {
  const listed = await createLocalGitClient(root).listWorktrees(options);

  return Promise.all(
    listed.map(async ({ branch: attached, prunable, ...entry }): Promise<GitCheckout> => {
      // Git does not call a locked worktree prunable.
      const missing = prunable || !hasCheckout(entry.root);
      const operation =
        attached === undefined && !missing ? await operationIn(entry.root) : undefined;
      const branch = attached?.startsWith(LOCAL) ? attached.slice(LOCAL.length) : operation?.branch;

      return {
        ...entry,
        ...(branch !== undefined ? { branch } : {}),
        detached: attached === undefined,
        missing,
        rebasing: operation?.kind === 'rebase',
      };
    }),
  );
}

/** The `git bisect` in the checkout, with the branch it returns to; `undefined`: there is none. */
export async function bisectIn(
  root: string,
): Promise<{ readonly kind: 'bisect'; readonly branch?: string } | undefined> {
  const directory = await gitDirectoryOf(root);
  if (directory === undefined || !existsSync(join(directory, 'BISECT_LOG'))) {
    return undefined;
  }

  // Gone when the bisect ended in between.
  const start = await readFile(join(directory, 'BISECT_START'), 'utf8').catch(() => '');
  const branch = start.trim();

  // Started from no branch, it returns to a commit.
  return { kind: 'bisect', ...(branch === '' || isCommitId(branch) ? {} : { branch }) };
}

const hasCheckout = (root: string): boolean => existsSync(join(root, '.git'));

/** `undefined` also when the worktree was removed meanwhile. */
async function operationIn(
  root: string,
): Promise<{ readonly kind: string; readonly branch?: string } | undefined> {
  try {
    return (await gitOperationIn(root)) ?? (await bisectIn(root));
  } catch (error) {
    if (hasCheckout(root)) {
      throw error;
    }

    return undefined;
  }
}
