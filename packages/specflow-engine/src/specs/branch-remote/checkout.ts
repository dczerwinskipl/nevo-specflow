import type { SpecFlowEngine } from '../../application';
import { createLocalGitClient } from '../../version-control/git/client';
import { assertSharedResourcesAvailable, SharedResourceError } from '../coordination/resources';
import type { ClaimSelf } from '../durable';

export interface Checkout {
  readonly root: string;
  readonly resources: readonly string[];
}

/** The checkout that has `branch`, or `undefined` when none does. */
export async function checkoutOf(
  engine: SpecFlowEngine,
  branch: string,
): Promise<Checkout | undefined> {
  const worktrees = await createLocalGitClient(engine.context.project.homeRoot).listWorktrees();
  const root = worktrees.find(
    (entry) => entry.branch === 'refs/heads/' + branch && !entry.prunable,
  )?.root;

  return root === undefined
    ? undefined
    : { root, resources: await resourcesOf(engine, branch, root) };
}

/** What a move of `branch` with the files of the checkout at `root` needs for itself. */
export async function resourcesOf(
  engine: SpecFlowEngine,
  branch: string,
  root: string,
): Promise<readonly string[]> {
  const { workspaces } = await engine.readRegistry();
  const registered = workspaces.find((entry) => samePath(entry.root, root));

  return [
    refResource(branch),
    ...(registered !== undefined ? ['checkout:' + registered.workspaceId] : []),
  ];
}

export const samePath = (left: string, right: string): boolean =>
  process.platform === 'win32' ? left.toLowerCase() === right.toLowerCase() : left === right;

export const refResource = (branch: string): string => 'ref:refs/heads/' + branch.toLowerCase();

/** Whether an agent or another SpecFlow operation than `self` holds one of `resources`. */
export async function isHeld(
  engine: SpecFlowEngine,
  resources: readonly string[],
  self?: ClaimSelf,
): Promise<boolean> {
  try {
    await assertSharedResourcesAvailable(engine.context, resources, self);

    return false;
  } catch (error) {
    if (error instanceof SharedResourceError && error.code === 'RESOURCE_CONFLICT') {
      return true;
    }

    throw error;
  }
}
