import { basename } from 'node:path';

import type { SpecFlowEngine } from '../../application';
import type { WorkspaceRegistry } from '../../project/workspace/registry/types';
import { createLocalGitClient } from '../../version-control/git/client';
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
  /** Absent: SpecFlow does not know this checkout. */
  readonly workspaceId?: string;
  /** Git still lists it, and its folder is gone. */
  readonly missing?: true;
}

export interface CheckedOut {
  readonly worktree: RepositoryWorktree;
  readonly head: string;
  /** Absent: HEAD is detached, as during a rebase. */
  readonly branch?: string;
}

const LOCAL = 'refs/heads/';

/** The worktrees Git lists, without the temporary ones of a Close. */
export async function readRepositoryWorktrees(
  engine: SpecFlowEngine,
  registry: WorkspaceRegistry,
): Promise<readonly CheckedOut[]> {
  const { homeRoot, stateRoot } = engine.context.project;
  const scratch = integrationScratchRoot(stateRoot);
  const listed = await createLocalGitClient(homeRoot).listWorktrees();

  return listed
    .filter(({ root }) => !isBelow(root, scratch))
    .map(({ root, head, branch, prunable }) => {
      const registered = registry.workspaces.find((entry) => samePath(entry.root, root));

      return {
        worktree: {
          name: basename(root),
          kind: samePath(root, homeRoot) ? 'home' : 'linked',
          managed: registered?.managed ?? false,
          ...(registered ? { workspaceId: registered.workspaceId } : {}),
          ...(prunable ? { missing: true } : {}),
        },
        head,
        ...(branch?.startsWith(LOCAL) ? { branch: branch.slice(LOCAL.length) } : {}),
      };
    });
}

const isBelow = (path: string, folder: string): boolean =>
  samePath(path.slice(0, folder.length), folder) && /^[/\\]/u.test(path.slice(folder.length));
