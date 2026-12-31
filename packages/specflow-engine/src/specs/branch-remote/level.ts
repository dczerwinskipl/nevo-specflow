import type { SpecFlowEngine } from '../../application';
import { withProjectControlLock } from '../../project/control-lock';
import {
  checkoutMatches,
  finishBranchMove,
  isDetachedAt,
  moveCheckedOutBranch,
} from '../../version-control/git/checked-out-branch';
import { publishGitFastForward } from '../../version-control/git/integration';
import { awaitGitRefLocks } from '../../version-control/git/ref-locks';
import { remoteBranchRef } from '../../version-control/git/refs';
import type { RemoteFailure } from '../../version-control/remote/port';
import {
  aheadBehind,
  attachedBranch,
  containsCommit,
  hasHead,
  keepCommit,
  resolveCommit,
  type MergedFacts,
} from '../branch-update';
import type { ClaimSelf } from '../durable';
import { disabledIntegrationHooksDirectory } from '../lifecycle/git/scratch-directories';
import { samePath } from '../../version-control/git/checkouts';
import { checkoutOf, resourcesOf } from './checkout';
import { obstacleTo, uncommittedIn, useOf, type CheckoutObstacle } from './checkout-move';
import { fetchProjectRemote } from './fetch';
import { fetchHeads } from './merged-heads';
import { branchesWithOwnCommits, changesIn, countUnprovenCommits } from './own-commits';

/** More own commits than this are not proved one by one: they stop the move. */
const PROVED_MAX = 200;

export interface LevelMove {
  readonly from: string;
  readonly to: string;
}

export interface LevelRequest {
  /** The integration branch the change request was merged into. */
  readonly branch: string;
  /** The commit there that brought it: the main folder has to get at least this one. */
  readonly mergeCommit: string;
  /** Who asks: its own claim on the main folder does not stop it. */
  readonly self: ClaimSelf;
  /** The merged change requests of these branches, as the host has them; none without a host to ask. */
  readonly mergedChanges: (branches: readonly string[]) => Promise<MergedFacts>;
  /**
   * Records the move. It runs right before it, once everything is checked, under the control lock,
   * which it therefore cannot take. When it throws, nothing has moved.
   */
  readonly beforeMove: (move: LevelMove) => Promise<void>;
  /** The move `beforeMove` recorded last, when its end was not seen. */
  readonly interrupted?: LevelMove;
}

/** Why the branch is not level. Nothing was lost, and asking again is always safe. */
export type LevelObstacle =
  /** The last fetch failed. */
  | { readonly reason: 'not-fetched'; readonly failure: RemoteFailure }
  /** The project has no remote, or its branch there does not have `mergeCommit` (yet). */
  | { readonly reason: 'not-on-remote' }
  /** The main folder is on another branch or on none, so it does not show what was merged. */
  | { readonly reason: 'main-folder-elsewhere' }
  /** The branch has own commits, and the host did not say which change requests were merged. */
  | { readonly reason: 'host-silent' }
  /** `count` commits of the branch are not proved to be on the remote's. */
  | { readonly reason: 'own-commits'; readonly count: number }
  | CheckoutObstacle;

export type LevelResult =
  { readonly level: true; readonly commit: string } | ({ readonly level: false } & LevelObstacle);

const stop = (obstacle: LevelObstacle): LevelResult => ({ level: false, ...obstacle });

/**
 * The ref that keeps a commit the integration branch was on: one for each commit, so none is replaced.
 * SpecFlow never deletes one.
 */
export const keptMainRef = (commit: string): string => `refs/nevo/main-before/${commit}`;

/**
 * Brings the local integration branch, checked out in the main folder, to the remote's as of a fetch
 * made now. Forward when it can; with commits of its own only when each is proved to be merged there
 * ({@link countUnprovenCommits}), and what it was on stays under {@link keptMainRef}. Any doubt is an
 * obstacle and moves nothing. No file of the main folder is lost: Git itself refuses to overwrite one.
 */
export async function levelMain(
  engine: SpecFlowEngine,
  request: LevelRequest,
): Promise<LevelResult> {
  const { branch, interrupted } = request;
  const home = engine.context.project.homeRoot;
  if (interrupted !== undefined && (await isDetachedAt(home, interrupted.to))) {
    const finished = await withProjectControlLock(engine.context, () =>
      finishInterrupted(engine, request, interrupted),
    );
    if (finished !== undefined) {
      return finished;
    }
  }

  const fetched = await fetchProjectRemote(engine, { fresh: true });
  if (fetched.remote === null) {
    return stop({ reason: 'not-on-remote' });
  }

  const { remote, fetch } = fetched;
  if (fetch?.failure !== undefined) {
    return stop({ reason: 'not-fetched', failure: fetch.failure });
  }

  const [from, to] = await Promise.all([
    resolveCommit(home, 'refs/heads/' + branch),
    resolveCommit(home, remoteBranchRef(remote.name, branch)),
  ]);
  if (to === undefined || !(await containsCommit(home, to, request.mergeCommit))) {
    return stop({ reason: 'not-on-remote' });
  }

  if (from === undefined) {
    return stop({ reason: 'main-folder-elsewhere' });
  }

  // Everything that needs the network or time comes before the lock. Commits do not change, so the
  // proof holds for as long as the branch is on `from`.
  const { ahead } = await aheadBehind(home, from, to);
  const loss = ahead === 0 ? undefined : await lossOf(engine, request, { from, to, ahead }, remote);

  return withProjectControlLock(engine.context, () =>
    levelTo(engine, request, { from, to, isForward: ahead === 0, loss }),
  );
}

/** What stops the own commits from being left behind; `undefined`: every one is proved. */
async function lossOf(
  engine: SpecFlowEngine,
  { branch, mergedChanges }: LevelRequest,
  { from, to, ahead }: LevelMove & { readonly ahead: number },
  remote: { readonly name: string },
): Promise<LevelObstacle | undefined> {
  if (ahead > PROVED_MAX) {
    return { reason: 'own-commits', count: ahead };
  }

  const own = { root: engine.context.project.homeRoot, from, to };
  const branches = await branchesWithOwnCommits(own, { branch, remote: remote.name });
  const merged = branches.length === 0 ? [] : await mergedChanges(branches);
  if (merged === 'unknown') {
    return { reason: 'host-silent' };
  }

  const changes = await changesIn(own, branch, merged);
  const missing = [];
  for (const change of changes) {
    if (!(await hasHead(own.root, change))) {
      missing.push(change);
    }
  }

  await fetchHeads(engine, { root: own.root, remote, missing });
  const count = await countUnprovenCommits(own, changes);

  return count === 0 ? undefined : { reason: 'own-commits', count };
}

interface Checked extends LevelMove {
  readonly isForward: boolean;
  readonly loss: LevelObstacle | undefined;
}

/** The checks of the main folder and the move. The caller holds the control lock. */
async function levelTo(
  engine: SpecFlowEngine,
  request: LevelRequest,
  { from, to, isForward, loss }: Checked,
): Promise<LevelResult> {
  const { branch, self } = request;
  const home = engine.context.project.homeRoot;
  const checkout = await checkoutOf(engine, branch);
  if (checkout === undefined || !samePath(checkout.root, home)) {
    return stop({ reason: 'main-folder-elsewhere' });
  }

  const now = await resolveCommit(home, 'refs/heads/' + branch);
  if (now === to) {
    return { level: true, commit: to };
  }

  const use = await useOf(engine, checkout, self);
  if (use !== undefined) {
    return stop(use);
  }

  const uncommitted = await uncommittedIn(home);
  if (uncommitted !== undefined) {
    return stop(uncommitted);
  }

  if (now !== from) {
    return stop({ reason: 'changed-meanwhile' });
  }

  if (loss !== undefined) {
    return stop(loss);
  }

  const disabledHooksDirectory = await disabledIntegrationHooksDirectory(engine);

  const moved = await moving(to, async () => {
    await awaitGitRefLocks(home, branch);
    if (!isForward) {
      await keepCommit(home, keptMainRef(from), from);
    }

    await request.beforeMove({ from, to });
    if (!isForward) {
      return moveCheckedOutBranch({ root: home, branch, from, to });
    }

    await publishGitFastForward({
      root: home,
      expectedTargetCommit: from,
      expectedTargetBranch: branch,
      disabledHooksDirectory,
      sourceCommit: to,
    });

    return true;
  });

  return moved.level && !(await isCheckedOutAt(home, branch, to))
    ? stop({ reason: 'changed-meanwhile' })
    : moved;
}

/**
 * Whether the checkout is on `branch` with the files of `commit`. Untracked files do not count: a
 * changed `.gitignore` can show ones that were there before.
 */
async function isCheckedOutAt(root: string, branch: string, commit: string): Promise<boolean> {
  return (
    (await attachedBranch(root)) === branch &&
    (await resolveCommit(root, 'HEAD')) === commit &&
    (await checkoutMatches(root, commit))
  );
}

/** The end of a move that stopped with HEAD detached; `undefined`: the main folder is on its branch. */
async function finishInterrupted(
  engine: SpecFlowEngine,
  { branch, self }: LevelRequest,
  { from, to }: LevelMove,
): Promise<LevelResult | undefined> {
  const root = engine.context.project.homeRoot;
  // Moved here, the branch would take the commit away under the files of another worktree.
  const checkout = await checkoutOf(engine, branch);
  if (checkout !== undefined) {
    return samePath(checkout.root, root) ? undefined : stop({ reason: 'main-folder-elsewhere' });
  }

  const resources = await resourcesOf(engine, branch, root);
  const use = await useOf(engine, { root, resources }, self);
  if (use !== undefined) {
    return stop(use);
  }

  const result = await moving(to, () => finishBranchMove({ root, branch, from, to }));

  // The remote may have moved on since: the ordinary way says whether this is level.
  return result.level ? undefined : result;
}

/** What `move` came to: level at `to`, or what stopped it. */
async function moving(to: string, move: () => Promise<boolean>): Promise<LevelResult> {
  const obstacle = await obstacleTo(move);

  return obstacle === undefined ? { level: true, commit: to } : stop(obstacle);
}
