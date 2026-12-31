import type { SpecFlowEngine } from '../../../application';
import { GitCapabilityError } from '../../../git/errors';
import { readCheckouts } from '../../../version-control/git/checkouts';
import { createLocalGitClient } from '../../../version-control/git/client';
import { projectGitPolicyWith } from '../../../version-control/worktrees/config';
import { gitRead } from '../../branch-update';
import { discoverSpecifications } from '../../discovery';
import { SPECIFICATION_ROOT } from '../../repository';
import { isHeld, refResource, resourcesOf, samePath, type Checkout } from '../checkout';
import { uncommittedIn, useOf, type CheckoutObstacle } from '../checkout-move';
import type { CommitsMove } from './record';

/** What stands in the way in the checkout that has the integration branch. */
export type PlaceObstacle =
  | CheckoutObstacle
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
   * and the commit of the remote has none.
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
    };

const ACTIVE = SPECIFICATION_ROOT + '/active';
const ARCHIVE = SPECIFICATION_ROOT + '/archive';

/** Where `branch` is checked out, and whether it can be moved there without losing anything. */
export async function placeOf(engine: SpecFlowEngine, move: CommitsMove): Promise<Place> {
  const home = engine.context.project.homeRoot;
  const { branch } = move;
  const holders = (await readCheckouts(home)).filter((entry) => entry.branch === branch);
  if (holders.length === 0) {
    return (await isHeld(engine, resourcesFor(move))) ? { obstacle: { reason: 'busy' } } : {};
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
  const obstacle = (await useOf(engine, checkout)) ?? (await uncommittedIn(root));
  if (obstacle !== undefined) {
    return { obstacle };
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
    slugsIn(home, ACTIVE, ['diff', '--no-renames', '--name-only', '-z', `${to}...${from}`]),
    slugsIn(home, ACTIVE, ['ls-tree', '-r', '--name-only', '-z', to]),
    slugsIn(home, ARCHIVE, ['ls-tree', '-r', '--name-only', '-z', to]),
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
  { branch, to }: CommitsMove,
): Promise<boolean> {
  const home = engine.context.project.homeRoot;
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

/** The Specifications with files in `folder` that `command` lists. */
const slugsIn = async (
  home: string,
  folder: string,
  command: readonly string[],
): Promise<ReadonlySet<string>> =>
  new Set(
    (await gitRead(home, [...command, '--', folder + '/']))
      .split('\0')
      .flatMap((path) => (path === '' ? [] : [path.slice(folder.length + 1).split('/')[0]!])),
  );
