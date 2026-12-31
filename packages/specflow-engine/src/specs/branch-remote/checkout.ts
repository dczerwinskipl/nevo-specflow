import type { SpecFlowEngine } from '../../application';
import { bisectIn, readCheckouts } from '../../version-control/git/checkouts';
import { gitOperationState } from '../branch-update';
import { assertSharedResourcesAvailable, SharedResourceError } from '../coordination/resources';
import type { ClaimSelf } from '../durable';

export interface Checkout {
  readonly root: string;
  readonly resources: readonly string[];
  /** Its folder is gone, but Git keeps it for the branch: it is locked. */
  readonly missing?: true;
}

/**
 * The checkout that has `branch`, also in the middle of a rebase or a bisect of it, or `undefined` when
 * none does. One whose folder is gone counts only while it is locked.
 */
export async function checkoutOf(
  engine: SpecFlowEngine,
  branch: string,
): Promise<Checkout | undefined> {
  const holders = (await readCheckouts(engine.context.project.homeRoot)).filter(
    (entry) => entry.branch === branch && (!entry.missing || entry.locked),
  );
  const found = holders.find((entry) => !entry.missing) ?? holders[0];

  return (
    found && {
      root: found.root,
      resources: await resourcesOf(engine, branch, found.root),
      ...(found.missing ? { missing: true } : {}),
    }
  );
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

/** What Git does in the checkout: an operation that waits for its end, and one that runs right now. */
export async function gitWorkIn(
  root: string,
): Promise<{ readonly isUnfinished: boolean; readonly isIndexLocked: boolean }> {
  const [operation, bisect] = await Promise.all([gitOperationState(root), bisectIn(root)]);

  return {
    isUnfinished:
      operation.mergeHead !== undefined ||
      operation.otherOperation !== undefined ||
      bisect !== undefined,
    isIndexLocked: operation.indexLocked,
  };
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
