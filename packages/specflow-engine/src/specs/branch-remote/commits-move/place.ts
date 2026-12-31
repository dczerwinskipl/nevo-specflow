import type { SpecFlowEngine } from '../../../application';
import { readCheckouts } from '../../../version-control/git/checkouts';
import { createLocalGitClient } from '../../../version-control/git/client';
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
  /** The commit of the remote has no `.nevo/config.yaml` that works, and the main folder needs one. */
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

const ACTIVE = SPECIFICATION_ROOT + '/active/';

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
  { from, to }: CommitsMove,
  root: string,
): Promise<{ readonly obstacle: PlaceObstacle } | { readonly activeAgain?: number }> {
  const home = engine.context.project.homeRoot;
  const { workspaces } = await engine.readRegistry();
  const workspace = workspaces.find((entry) => samePath(entry.root, root));
  if (workspace === undefined) {
    return {};
  }

  if (samePath(root, home)) {
    const { status } = await createLocalGitClient(home).inspectBaseProjectConfig(to);
    if (status !== 'usable') {
      return { obstacle: { reason: 'no-configuration-there' } };
    }
  }

  const changed = await activeSlugs(home, [
    'diff',
    '--no-renames',
    '--name-only',
    '-z',
    `${to}...${from}`,
  ]);
  if (changed.size === 0) {
    return {};
  }

  // One with a worktree of its own is not among them: its files here are a copy.
  const here = (await discoverSpecifications(engine)).flatMap((found) =>
    found.status === 'available' && found.workspaceId === workspace.workspaceId
      ? [found.specification]
      : [],
  );
  const touched = (location: 'active' | 'archive') =>
    here.filter((entry) => entry.location === location && changed.has(entry.slug));
  const count = touched('active').length;
  if (count > 0) {
    return { obstacle: { reason: 'active-specifications', count } };
  }

  const archived = touched('archive');
  if (archived.length === 0) {
    return {};
  }

  const there = await activeSlugs(home, ['ls-tree', '-r', '--name-only', '-z', to]);
  const activeAgain = archived.filter(({ slug }) => there.has(slug)).length;

  return activeAgain === 0 ? {} : { activeAgain };
}

/** The Specifications with files in `specs/active` that `command` lists. */
const activeSlugs = async (
  home: string,
  command: readonly string[],
): Promise<ReadonlySet<string>> =>
  new Set(
    (await gitRead(home, [...command, '--', ACTIVE]))
      .split('\0')
      .filter((path) => path.startsWith(ACTIVE))
      .map((path) => path.slice(ACTIVE.length).split('/')[0]!),
  );
