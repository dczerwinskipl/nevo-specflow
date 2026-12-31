import type { SpecFlowEngine } from '../../../application';
import { GitCapabilityError } from '../../../git/errors';
import { readCheckouts, samePath } from '../../../version-control/git/checkouts';
import { createLocalGitClient } from '../../../version-control/git/client';
import { projectGitPolicyWith } from '../../../version-control/worktrees/config';
import { gitRead } from '../../branch-update';
import { discoverSpecifications } from '../../discovery';
import { gitWorkIn, isHeld, refResource, resourcesOf, type Checkout } from '../checkout';
import { uncommittedIn, type CheckoutObstacle } from '../checkout-move';
import { ACTIVE_FOLDER, ARCHIVE_FOLDER, slugsAt, slugsIn } from '../specification-folders';
import { filesLeftBy } from './files-left';
import { leftLockIn, type LeftLock } from './left-lock';
import type { CommitsMove } from './record';

/** What stands in the way in the checkout that has the integration branch. */
export type PlaceObstacle =
  | CheckoutObstacle
  | LeftLock
  /**
   * SpecFlow does not touch the worktree that has the branch: its folder is not there (`locked`: and Git
   * keeps it, `git worktree lock`), or there are several of them.
   */
  | {
      readonly reason: 'checkout-unavailable';
      readonly cause: 'missing' | 'locked' | 'several';
    }
  /** These commits have files of `count` Specifications that are worked on in that very checkout. */
  | { readonly reason: 'active-specifications'; readonly count: number }
  /**
   * `count` closed Specifications of that checkout are only in these commits: the commit of the remote
   * has them neither as active nor as archived, and SpecFlow does not work without their files.
   */
  | { readonly reason: 'archived-specifications'; readonly count: number }
  /**
   * The main folder needs a `.nevo/config.yaml` that works, with Git on and this integration branch,
   * and the commit of the remote has none, or these commits install the definitions of the project, and
   * without them no Specification has a workflow.
   */
  | { readonly reason: 'no-configuration-there' };

export type Place =
  | { readonly obstacle: PlaceObstacle }
  | {
      readonly obstacle?: undefined;
      /** Absent: the branch is checked out nowhere. */
      readonly checkout?: Checkout;
      /** How many Specifications these commits archive: in the checkout they are active again. */
      readonly activeAgain?: number;
      /**
       * Files that this move had put in their new state when it was stopped, and Git does not know of it.
       * With them `activeAgain` is not known.
       */
      readonly toStage?: readonly string[];
    };

/**
 * Where `branch` is checked out, and whether it can be moved there without losing anything.
 * `isInterrupted`: this move is on record, so files can be half moved. What is uncommitted are then only
 * the other ones.
 */
export async function placeOf(
  engine: SpecFlowEngine,
  move: CommitsMove,
  { isInterrupted }: { readonly isInterrupted: boolean },
): Promise<Place> {
  const home = engine.context.project.homeRoot;
  const { branch } = move;
  const holders = (await readCheckouts(home)).filter((entry) => entry.branch === branch);
  if (holders.length === 0) {
    const obstacle = (await isHeld(engine, resourcesFor(move)))
      ? ({ reason: 'busy' } as const)
      : await leftLockIn(home, branch);

    return obstacle ? { obstacle } : {};
  }

  const present = holders.filter(({ missing }) => !missing);
  const cause = holders.some(({ missing, locked }) => missing && locked)
    ? 'locked'
    : present.length === 0
      ? 'missing'
      : present.length > 1
        ? 'several'
        : undefined;
  if (cause !== undefined) {
    return { obstacle: { reason: 'checkout-unavailable', cause } };
  }

  const { root } = present[0]!;
  const checkout = await checkoutAt(engine, move, root);
  const use = (await useHere(engine, move, checkout)) ?? (await leftLockIn(root, branch));
  if (use !== undefined) {
    return { obstacle: use };
  }

  const left = isInterrupted ? await filesLeftBy(root, move) : undefined;
  if (left !== undefined && left.moved.length > 0) {
    // What SpecFlow needs here was looked at before the first file moved.
    return left.others.length > 0
      ? { obstacle: { reason: 'dirty', paths: left.others } }
      : { checkout, toStage: left.toStage };
  }

  const uncommitted = await uncommittedIn(root);
  if (uncommitted !== undefined) {
    return { obstacle: uncommitted };
  }

  const needed = await neededHere(engine, move, root);

  return 'obstacle' in needed ? needed : { checkout, ...needed };
}

/** The checkout at `root` with all that the move needs for itself. */
export const checkoutAt = async (
  engine: SpecFlowEngine,
  move: CommitsMove,
  root: string,
): Promise<Checkout> => ({
  root,
  resources: [
    ...new Set([...resourcesFor(move), ...(await resourcesOf(engine, move.branch, root))]),
  ],
});

/** Who or what works in the checkout, or a lock that nobody took away there; see `useOf`. */
export async function useHere(
  engine: SpecFlowEngine,
  { branch }: CommitsMove,
  { root, resources }: Checkout,
): Promise<CheckoutObstacle | LeftLock | undefined> {
  if (await isHeld(engine, resources)) {
    return { reason: 'busy' };
  }

  const { isUnfinished, isIndexLocked } = await gitWorkIn(root);
  if (isUnfinished) {
    return { reason: 'unfinished-operation' };
  }

  return isIndexLocked ? ((await leftLockIn(root, branch)) ?? { reason: 'busy' }) : undefined;
}

const resourcesFor = ({ branch, name }: CommitsMove): readonly string[] => [
  refResource(branch),
  refResource(name),
];

/** What SpecFlow itself needs of the files that only these commits have. */
async function neededHere(
  engine: SpecFlowEngine,
  move: CommitsMove,
  root: string,
): Promise<{ readonly obstacle: PlaceObstacle } | { readonly activeAgain?: number }> {
  const { from, to } = move;
  const home = engine.context.project.homeRoot;
  const { workspaces, specBindings } = await engine.readRegistry();
  const workspaceId = workspaces.find((entry) => samePath(entry.root, root))?.workspaceId;
  if (workspaceId === undefined) {
    return {};
  }

  if (samePath(root, home) && !(await isConfiguredAt(engine, move))) {
    return { obstacle: { reason: 'no-configuration-there' } };
  }

  // One with a worktree of its own is not among them: its files here are a copy.
  const elsewhere = new Set(
    specBindings.flatMap((entry) => (entry.workspaceId === workspaceId ? [] : [entry.specId])),
  );
  const [found, changed, active, archived] = await Promise.all([
    discoverSpecifications(engine, (specId) => !elsewhere.has(specId)),
    slugsIn(home, ACTIVE_FOLDER, ['diff', '--no-renames', '--name-only', '-z', `${to}...${from}`]),
    slugsAt(home, ACTIVE_FOLDER, to),
    slugsAt(home, ARCHIVE_FOLDER, to),
  ]);
  const here = found.flatMap((entry) =>
    entry.status === 'available' && entry.workspaceId === workspaceId
      ? [
          {
            isActive: entry.specification.location === 'active',
            isChanged: changed.has(entry.specification.slug),
            isActiveThere: active.has(entry.specification.slug),
            // The registry goes on naming this checkout for it, and nothing can read it there.
            isLost:
              entry.binding === 'explicit' &&
              !active.has(entry.specification.slug) &&
              !archived.has(entry.specification.slug),
          },
        ]
      : [],
  );
  const inUse = here.filter((entry) => entry.isActive && (entry.isChanged || entry.isLost)).length;
  if (inUse > 0) {
    return { obstacle: { reason: 'active-specifications', count: inUse } };
  }

  const lost = here.filter(({ isLost }) => isLost).length;
  if (lost > 0) {
    return { obstacle: { reason: 'archived-specifications', count: lost } };
  }

  const activeAgain = here.filter(
    (entry) => !entry.isActive && entry.isChanged && entry.isActiveThere,
  ).length;

  return activeAgain === 0 ? {} : { activeAgain };
}

/** Whether SpecFlow goes on in the main folder, and finds this move again, with the settings at `to`. */
async function isConfiguredAt(
  engine: SpecFlowEngine,
  { branch, from, to }: CommitsMove,
): Promise<boolean> {
  const home = engine.context.project.homeRoot;
  if ((await hasDefinitions(home, from)) && !(await hasDefinitions(home, to))) {
    return false;
  }

  const { status } = await createLocalGitClient(home).inspectBaseProjectConfig(to);
  if (status !== 'usable') {
    return false;
  }

  const raw = await gitRead(home, ['show', `${to}:.nevo/config.yaml`]);
  try {
    const policy = await projectGitPolicyWith(engine.context, raw);

    return policy.enabled && policy.integrationTargetBranch === branch;
  } catch (error) {
    if (error instanceof GitCapabilityError && error.code === 'GIT_POLICY_INVALID') {
      return false;
    }

    throw error;
  }
}

const hasDefinitions = async (home: string, commit: string): Promise<boolean> =>
  (await gitRead(home, ['ls-tree', '--name-only', commit, '--', '.nevo/definitions'])) !== '';
