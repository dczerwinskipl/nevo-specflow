import { basename } from 'node:path';

import type { SpecFlowEngine } from '../../application';
import type { WorkspaceRegistry } from '../../project/workspace/registry/types';
import { readCheckouts } from '../../version-control/git/checkouts';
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
  readonly worktree: RepositoryWorktree;
  readonly head: string;
  /** The branch it is on, or the one it rebases or bisects; absent: neither. */
  readonly branch?: string;
  /** HEAD is on no branch, also during a rebase or a bisect. */
  readonly detached: boolean;
}

/**
 * The worktrees Git lists, without the temporary ones of a Close. `unusable`: the ids of the registered
 * checkouts that failed their verification.
 */
export async function readRepositoryWorktrees(
  engine: SpecFlowEngine,
  registry: WorkspaceRegistry,
  unusable: ReadonlySet<string>,
): Promise<readonly CheckedOut[]> {
  const { homeRoot, stateRoot } = engine.context.project;
  const scratch = integrationScratchRoot(stateRoot);

  return (await readCheckouts(homeRoot))
    .filter(({ root }) => !isBelow(root, scratch))
    .map(({ root, head, branch, detached, missing, rebasing }): CheckedOut => {
      const registered = registry.workspaces.find(
        (entry) => samePath(entry.root, root) && (missing || !unusable.has(entry.workspaceId)),
      );

      return {
        worktree: {
          name: basename(root),
          kind: samePath(root, homeRoot) ? 'home' : 'linked',
          managed: registered?.managed ?? false,
          ...(registered ? { workspaceId: registered.workspaceId } : {}),
          ...(missing ? { missing } : {}),
          ...(rebasing ? { rebasing } : {}),
        },
        head,
        ...(branch !== undefined ? { branch } : {}),
        detached,
      };
    });
}

const isBelow = (path: string, folder: string): boolean =>
  samePath(path.slice(0, folder.length), folder) && /^[/\\]/u.test(path.slice(folder.length));
