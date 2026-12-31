import { existsSync } from 'node:fs';
import { basename, join } from 'node:path';

import type { SpecFlowEngine } from '../../application';
import type { WorkspaceRegistry } from '../../project/workspace/registry/types';
import { executeGit } from '../../git/process';
import { createLocalGitClient } from '../../version-control/git/client';
import { readLocalBranch } from '../../version-control/git/local-branch';
import { gitOperationIn } from '../../version-control/git/unfinished-operation';
import { samePath } from '../branch-remote/checkout';
import { integrationScratchRoot } from '../lifecycle/git/scratch-directories';

/** A checkout of the repository. Its path is never a part of it. */
export interface RepositoryWorktree {
  /** The name of its folder. */
  readonly name: string;
  /** `home`: the main folder of the project. */
  readonly kind: 'home' | 'linked';
  /** SpecFlow made it, and removes it with a Close. */
  readonly managed: boolean;
  /** Absent: SpecFlow does not know this checkout, also one made by hand where it had its own. */
  readonly workspaceId?: string;
  /** Git still lists it, and its folder is gone. */
  readonly missing?: true;
  /** A rebase in it is not finished. The branch is in use, though HEAD is on none. */
  readonly rebasing?: true;
}

export interface CheckedOut {
  /** For reads in it: never a part of an answer. */
  readonly root: string;
  readonly worktree: RepositoryWorktree;
  readonly head: string;
  /** The branch it is on, or the one it rebases; absent: neither. */
  readonly branch?: string;
  /** HEAD is on no branch, also during a rebase. */
  readonly detached: boolean;
}

const LOCAL = 'refs/heads/';

/**
 * The worktrees Git lists, without the temporary ones of a Close. Git names no branch for one in the
 * middle of a rebase, so that is read from its files. `unusable`: the ids of the registered checkouts
 * that failed their verification.
 */
export async function readRepositoryWorktrees(
  engine: SpecFlowEngine,
  registry: WorkspaceRegistry,
  unusable: ReadonlySet<string>,
): Promise<readonly CheckedOut[]> {
  const { homeRoot, stateRoot } = engine.context.project;
  const scratch = integrationScratchRoot(stateRoot);
  const listed = await createLocalGitClient(homeRoot).listWorktrees();

  return Promise.all(
    listed
      .filter(({ root }) => !isBelow(root, scratch))
      .map(async ({ root, head, branch: attached, prunable }): Promise<CheckedOut> => {
        // Git does not call a locked worktree prunable.
        const missing = prunable || !hasCheckout(root);
        const registered = registry.workspaces.find(
          (entry) => samePath(entry.root, root) && (missing || !unusable.has(entry.workspaceId)),
        );
        const operation = attached === undefined && !missing ? await operationIn(root) : undefined;
        const branch = attached?.startsWith(LOCAL)
          ? attached.slice(LOCAL.length)
          : operation?.branch;

        return {
          root,
          worktree: {
            name: basename(root),
            kind: samePath(root, homeRoot) ? 'home' : 'linked',
            managed: registered?.managed ?? false,
            ...(registered ? { workspaceId: registered.workspaceId } : {}),
            ...(missing ? { missing } : {}),
            ...(operation?.kind === 'rebase' ? { rebasing: true } : {}),
          },
          head,
          ...(branch !== undefined ? { branch } : {}),
          detached: attached === undefined,
        };
      }),
  );
}

/** `git worktree add --force` gives a branch several: one whose folder is there says more. */
export function worktreeOf(
  worktrees: readonly CheckedOut[],
  branch: string,
): CheckedOut | undefined {
  const found = worktrees.filter((entry) => entry.branch === branch);

  return found.find(({ worktree }) => !worktree.missing) ?? found[0];
}

/**
 * With `core.ignorecase` a worktree can be on a name that no branch has: after `git checkout FEATURE`
 * its commits go to the branch `feature`, and Git lists the worktree under the name that was typed. Such
 * a worktree is given the name of its branch. `branches`: the names of all of them.
 */
export async function onListedBranches(
  root: string,
  worktrees: readonly CheckedOut[],
  branches: readonly string[],
): Promise<readonly CheckedOut[]> {
  const listed = new Set(branches);
  const spelled = new Map(branches.map((name) => [name.toLowerCase(), name]));
  const listedAs = ({ branch }: CheckedOut) =>
    branch === undefined || listed.has(branch) ? undefined : spelled.get(branch.toLowerCase());

  return worktrees.some((entry) => listedAs(entry) !== undefined) && (await ignoresCase(root))
    ? worktrees.map((entry) => ({ ...entry, branch: listedAs(entry) ?? entry.branch }))
    : worktrees;
}

/** {@link worktreeOf} of the branch `name`, for a caller that knows no other branch. */
export async function findWorktreeOf(
  root: string,
  worktrees: readonly CheckedOut[],
  name: string,
): Promise<CheckedOut | undefined> {
  const others = new Set(
    worktrees.flatMap(({ branch = name }) =>
      branch !== name && branch.toLowerCase() === name.toLowerCase() ? [branch] : [],
    ),
  );
  const branches = [name];
  for (const other of others) {
    if ((await readLocalBranch(root, other)).kind !== 'missing') {
      branches.push(other);
    }
  }

  return worktreeOf(await onListedBranches(root, worktrees, branches), name);
}

/** Exits with 1 when it is not set. */
const ignoresCase = async (root: string): Promise<boolean> =>
  (await executeGit(root, ['config', '--type=bool', 'core.ignorecase'])).stdout.trim() === 'true';

const hasCheckout = (root: string): boolean => existsSync(join(root, '.git'));

/** `undefined` also when the worktree was removed meanwhile. */
const operationIn = (root: string): ReturnType<typeof gitOperationIn> =>
  gitOperationIn(root).catch((error: unknown) => {
    if (hasCheckout(root)) {
      throw error;
    }

    return undefined;
  });

const isBelow = (path: string, folder: string): boolean =>
  samePath(path.slice(0, folder.length), folder) && /^[/\\]/u.test(path.slice(folder.length));
