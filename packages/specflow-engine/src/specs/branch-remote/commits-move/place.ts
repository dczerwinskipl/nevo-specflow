import type { SpecFlowEngine } from '../../../application';
import { readCheckouts } from '../../../version-control/git/checkouts';
import { createLocalGitClient } from '../../../version-control/git/client';
import { gitRead } from '../../branch-update';
import { isHeld, refResource, resourcesOf, samePath, type Checkout } from '../checkout';
import { uncommittedIn, useOf, type CheckoutObstacle } from '../checkout-move';
import type { CommitsMove } from './record';

/** What stands in the way in the checkout that has the integration branch. */
export type PlaceObstacle =
  | CheckoutObstacle
  /**
   * SpecFlow does not touch the worktree that has the branch: its folder is not there, somebody locked
   * it (`git worktree lock`), or there are several of them.
   */
  | {
      readonly reason: 'checkout-unavailable';
      readonly cause: 'missing' | 'locked' | 'several';
    }
  /** `count` active Specifications are in these commits, and SpecFlow works on them in that checkout. */
  | { readonly reason: 'active-specifications'; readonly count: number }
  /** The commit of the remote has no `.nevo/config.yaml` that works, and the main folder needs one. */
  | { readonly reason: 'no-configuration-there' };

export type Place =
  | { readonly obstacle: PlaceObstacle }
  /** `checkout` absent: the branch is checked out nowhere. */
  | { readonly obstacle?: undefined; readonly checkout?: Checkout };

const ACTIVE = 'specs/active/';

/** Where `branch` is checked out, and whether it can be moved there without losing anything. */
export async function placeOf(engine: SpecFlowEngine, move: CommitsMove): Promise<Place> {
  const home = engine.context.project.homeRoot;
  const { branch } = move;
  const holders = (await readCheckouts(home)).filter((entry) => entry.branch === branch);
  if (holders.length === 0) {
    return (await isHeld(engine, resourcesFor(move))) ? { obstacle: { reason: 'busy' } } : {};
  }

  const present = holders.filter(({ missing }) => !missing);
  const cause = holders.some(({ locked }) => locked)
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
  const obstacle =
    (await useOf(engine, checkout)) ??
    (await uncommittedIn(root)) ??
    (await neededHere(engine, move, root));

  return obstacle === undefined ? { checkout } : { obstacle };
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
): Promise<PlaceObstacle | undefined> {
  const home = engine.context.project.homeRoot;
  const { workspaces } = await engine.readRegistry();
  if (!workspaces.some((entry) => samePath(entry.root, root))) {
    return undefined;
  }

  if (samePath(root, home)) {
    const { status } = await createLocalGitClient(home).inspectBaseProjectConfig(to);
    if (status !== 'usable') {
      return { reason: 'no-configuration-there' };
    }
  }

  const changed = await gitRead(home, [
    'diff',
    '--name-only',
    '-z',
    `${to}...${from}`,
    '--',
    ACTIVE,
  ]);
  const count = new Set(
    changed
      .split('\0')
      .filter((path) => path.startsWith(ACTIVE))
      .map((path) => path.slice(ACTIVE.length).split('/')[0]),
  ).size;

  return count === 0 ? undefined : { reason: 'active-specifications', count };
}
