import { existsSync } from 'node:fs';
import { join } from 'node:path';

import type { SpecFlowEngine } from '../../../application';
import { GitCapabilityError } from '../../../git/errors';
import { executeGitMutation } from '../../../git/mutation';
import { withProjectControlLock } from '../../../project/control-lock';
import {
  CHECKOUT_TIMEOUT_MS,
  finishBranchMove,
  isDetachedAt,
  moveCheckedOutBranch,
} from '../../../version-control/git/checked-out-branch';
import {
  awaitGitRefLocks,
  isGitLockFileHeld,
  REF_LOCK_CONTENDED,
  retryOnGitLockContention,
} from '../../../version-control/git/ref-locks';
import { isAcceptedBranchName, remoteBranchRef } from '../../../version-control/git/refs';
import {
  aheadBehind,
  containsCommit,
  keepCommit,
  resolveCommit,
  stageExactly,
} from '../../branch-update';
import { checkoutOf, gitWorkIn, type Checkout } from '../checkout';
import { moveBranchRef, obstacleTo } from '../checkout-move';
import { enabledGitPolicy, fetchProjectRemote, projectRemote } from '../fetch';
import { keptMainRef } from '../level';
import { readProjectIntegrationBranch } from '../pull';
import { filesLeftBy } from './files-left';
import { lockIn, type LeftLock } from './left-lock';
import { nameObstacle, readBranchNames, type NameObstacle } from './name';
import { checkoutAt, placeOf, useHere, type PlaceObstacle } from './place';
import {
  readCommitsMoveRecord,
  removeCommitsMoveRecord,
  writeCommitsMoveRecord,
  type CommitsMove,
  type CommitsMoveRecord,
} from './record';

/** Why the commits stay where they are. Nothing was lost, and asking again is always safe. */
export type CommitsMoveObstacle =
  /** The project has no remote, or it has no branch of this name as of the last fetch. */
  | { readonly reason: 'not-on-remote' }
  | { readonly reason: 'no-local-branch' }
  /** Every commit of the branch is on the remote's. */
  | { readonly reason: 'nothing-to-move' }
  | NameObstacle
  | PlaceObstacle;

export interface CommitsMoveRequest {
  /** The project's integration branch, its commit and the remote's one, all as the person saw them. */
  readonly branch: string;
  readonly head: string;
  readonly target: string;
  /** Of the new branch. */
  readonly name: string;
}

export type CommitsMoveResult =
  | ({ readonly moved: true } & CommitsMove)
  | { readonly moved: false; readonly obstacle: CommitsMoveObstacle };

const REFLOG = 'nevo: commits moved to a new branch';
const HEADS = 'refs/heads/';

const refuse = (obstacle: CommitsMoveObstacle): CommitsMoveResult => ({ moved: false, obstacle });

/**
 * Puts the commits that only the local integration branch has on a new branch, and that branch back on
 * the remote's commit. The steps, each safe to stop after:
 *
 * 1. a record of the move. Nothing has changed;
 * 2. the new branch, at the commit of the integration branch: from here on it has every commit;
 * 3. the ref that keeps this commit ({@link keptMainRef});
 * 4. the integration branch with its files, see `moveCheckedOutBranch`; its ref alone when it is
 *    checked out nowhere;
 * 5. the record is removed.
 *
 * Every step is a compare-and-swap, and {@link whileOnBranch} is the only way to the last two. A refusal
 * takes the new branch away again. A move that did not end is finished by {@link resumeCommitsMove}, or
 * by the same request, also when Git was stopped while it moved the files. Nothing is pushed.
 */
export async function moveCommitsToBranch(
  engine: SpecFlowEngine,
  { branch, head: from, target: to, name }: CommitsMoveRequest,
): Promise<CommitsMoveResult> {
  if (!isAcceptedBranchName(name)) {
    return refuse({ reason: 'name-refused' });
  }

  const move = { branch, name, from, to };
  // Fetched before the lock. A failed fetch leaves the state of the last one.
  await fetchProjectRemote(engine);

  return withProjectControlLock(engine.context, async () => {
    const record = await readCommitsMoveRecord(engine.context);
    if (record !== undefined && !(await isIntegrationBranch(engine, record.branch))) {
      if (!(await isIntegrationBranch(engine, branch))) {
        return refuse({ reason: 'changed-meanwhile' });
      }

      const kept = await takeBack(engine, record);
      if (kept !== undefined) {
        return refuse(kept);
      }
    } else if (record !== undefined) {
      const isThisOne = isSameMove(record, move);
      const end = await finishFiles(engine, record);
      if (typeof end === 'object') {
        return refuse(end);
      }

      if (isThisOne) {
        return end === 'done' ? { moved: true, ...move } : attempt(engine, record, true);
      }

      // Files that are between this move and no other one keep it: it has to end first.
      const kept = end === 'not-begun' ? await takeBack(engine, record) : undefined;
      if (kept !== undefined) {
        return refuse(kept);
      }
    }

    const obstacle = await staleOf(engine, move);
    if (obstacle === 'already-moved') {
      return resultOf(move, await whileOnBranch(engine, move));
    }

    return obstacle === undefined ? attempt(engine, move, false) : refuse(obstacle);
  });
}

/**
 * Finishes the move that a stop of SpecFlow left. When something is in its way now, it stays on record:
 * the preview names it, and the same request tries again. With Git off, or another integration branch
 * in the settings, nothing is done. `undefined`: there was none.
 */
export async function resumeCommitsMove(
  engine: SpecFlowEngine,
): Promise<CommitsMoveResult | undefined> {
  const left = await readCommitsMoveRecord(engine.context);
  if (left === undefined) {
    return undefined;
  }

  // The Git command of before the stop can still be at work. A lock that stays is named below.
  await awaitGitRefLocks(left.root ?? engine.context.project.homeRoot, left.branch).catch(
    () => undefined,
  );

  return withProjectControlLock(engine.context, async () => {
    const record = await readCommitsMoveRecord(engine.context);
    if (record === undefined) {
      return undefined;
    }

    if (!(await isIntegrationBranch(engine, record.branch))) {
      return refuse({ reason: 'changed-meanwhile' });
    }

    const end = await finishFiles(engine, record);
    const obstacle =
      typeof end === 'object'
        ? end
        : end === 'done'
          ? undefined
          : await proceed(engine, record, true);
    if (obstacle?.reason === 'changed-meanwhile' && end === 'not-begun') {
      // The branch has other commits by now: this move can never go on.
      await takeBack(engine, record);
    }

    return resultOf(record, obstacle);
  });
}

const resultOf = (
  { branch, name, from, to }: CommitsMove,
  obstacle: CommitsMoveObstacle | undefined,
): CommitsMoveResult =>
  obstacle === undefined ? { moved: true, branch, name, from, to } : refuse(obstacle);

/** Whether the settings still name `branch`. Refused with Git off. */
export const isIntegrationBranch = async (
  engine: SpecFlowEngine,
  branch: string,
): Promise<boolean> => (await readProjectIntegrationBranch(engine)) === branch;

const isSameMove = (a: CommitsMove, b: CommitsMove): boolean =>
  a.branch === b.branch && a.name === b.name && a.from === b.from && a.to === b.to;

/** Whether the person saw what is there now. `already-moved`: by this request, whose answer was lost. */
async function staleOf(
  engine: SpecFlowEngine,
  { branch, name, from, to }: CommitsMove,
): Promise<CommitsMoveObstacle | 'already-moved' | undefined> {
  const home = engine.context.project.homeRoot;
  if (!(await isIntegrationBranch(engine, branch))) {
    return { reason: 'changed-meanwhile' };
  }

  const remote = await projectRemote(engine, await enabledGitPolicy(engine));
  const [head, target] = await Promise.all([
    resolveCommit(home, HEADS + branch),
    remote && resolveCommit(home, remoteBranchRef(remote.name, branch)),
  ]);
  if (target === undefined) {
    return { reason: 'not-on-remote' };
  }

  if (head === undefined) {
    return { reason: 'no-local-branch' };
  }

  if (from !== to && head === to && (await hasCommits(home, name, from))) {
    return 'already-moved';
  }

  if (head !== from || target !== to) {
    return { reason: 'changed-meanwhile' };
  }

  const { ahead } = await aheadBehind(home, from, to);

  return ahead === 0 ? { reason: 'nothing-to-move' } : undefined;
}

/** {@link proceed}, and what it began is taken back when it does not come to an end. */
async function attempt(
  engine: SpecFlowEngine,
  move: CommitsMoveRecord,
  isResumed: boolean,
): Promise<CommitsMoveResult> {
  const obstacle = await proceed(engine, move, isResumed);
  const record = obstacle === undefined ? undefined : await readCommitsMoveRecord(engine.context);
  if (record !== undefined) {
    await takeBack(engine, record);
  }

  return resultOf(move, obstacle);
}

/** All the steps. `isResumed`: the new branch may be there already. The caller holds the control lock. */
async function proceed(
  engine: SpecFlowEngine,
  move: CommitsMoveRecord,
  isResumed: boolean,
): Promise<CommitsMoveObstacle | undefined> {
  const home = engine.context.project.homeRoot;
  const { branch, name, from, to, root } = move;
  if ((await resolveCommit(home, HEADS + branch)) !== from) {
    return { reason: 'changed-meanwhile' };
  }

  const place = await placeOf(engine, move, { isInterrupted: isResumed });
  if (place.obstacle !== undefined) {
    return place.obstacle;
  }

  const taken = isResumed ? undefined : await nameTaken(engine, name);
  if (taken !== undefined) {
    return taken;
  }

  const { checkout, toStage = [] } = place;
  if (checkout === undefined && root !== undefined && (await hasMovedFiles(root, to))) {
    // The Git command of before a stop came to its end just now: the next request does the rest there.
    return { reason: 'busy' };
  }

  await writeCommitsMoveRecord(engine.context, {
    branch,
    name,
    from,
    to,
    ...(checkout ? { root: checkout.root } : {}),
  });
  if (!isResumed && !(await createBranch(home, name, from))) {
    // A branch of this name is not from here, so nothing is to be taken back.
    await removeCommitsMoveRecord(engine.context);

    return (await nameTaken(engine, name)) ?? { reason: 'busy' };
  }

  return whileOnBranch(engine, move, () =>
    obstacleTo(async () => {
      await awaitGitRefLocks(checkout?.root ?? home, branch);
      if (checkout && toStage.length > 0) {
        // Git goes on from what it had moved, and still refuses to replace what changes from now on.
        await stageExactly(checkout.root, toStage, (args, stdin) =>
          executeGitMutation(checkout.root, args, {
            timeoutMs: CHECKOUT_TIMEOUT_MS,
            outlivesSpecFlow: true,
            ...(stdin !== undefined ? { stdin } : {}),
          }),
        );
      }

      return moveBranch(home, move, checkout);
    }),
  );
}

/**
 * Every way to the end of a move goes through here: `step` moves the integration branch, and does not
 * run unless the new branch has the commits. It is made again when it is gone, also after the step, and
 * when that fails the record stays. `undefined`: the move is done, and its record removed.
 */
async function whileOnBranch(
  engine: SpecFlowEngine,
  move: CommitsMove,
  step?: () => Promise<CommitsMoveObstacle | undefined>,
): Promise<CommitsMoveObstacle | undefined> {
  const obstacle =
    (await putOnBranch(engine, move)) ??
    (step && ((await step()) ?? (await putOnBranch(engine, move))));
  if (obstacle === undefined) {
    await removeCommitsMoveRecord(engine.context);
  }

  return obstacle?.reason === 'busy' ? ((await lockOf(engine, move)) ?? obstacle) : obstacle;
}

/** The lock of a Git command that this move meets where it works: an old one, or `busy`. */
export async function lockOf(
  engine: SpecFlowEngine,
  move: CommitsMoveRecord,
): Promise<LeftLock | { readonly reason: 'busy' } | undefined> {
  const checkout = move.root === undefined ? await checkoutOf(engine, move.branch) : undefined;
  const root = move.root ?? checkout?.root;

  return lockIn(
    root !== undefined && isCheckout(root) ? root : engine.context.project.homeRoot,
    move,
  );
}

async function putOnBranch(
  engine: SpecFlowEngine,
  { name, from }: CommitsMove,
): Promise<NameObstacle | { readonly reason: 'busy' } | undefined> {
  const home = engine.context.project.homeRoot;
  if (!(await hasCommits(home, name, from))) {
    const taken = await nameTaken(engine, name);
    if (taken !== undefined) {
      return taken;
    }

    if (!(await createBranch(home, name, from))) {
      return { reason: 'busy' };
    }
  }

  await keepCommit(home, keptMainRef(from), from);

  return undefined;
}

/** Somebody may have gone on with the new branch: it has the commits as long as `from` is in it. */
async function hasCommits(home: string, name: string, from: string): Promise<boolean> {
  const made = await resolveCommit(home, HEADS + name);

  return made !== undefined && (await containsCommit(home, made, from));
}

/** `false`: the branch is not at `from` any more. */
async function moveBranch(
  home: string,
  { branch, from, to }: CommitsMove,
  checkout: Checkout | undefined,
): Promise<boolean> {
  if (checkout !== undefined) {
    return moveCheckedOutBranch({ root: checkout.root, branch, from, to });
  }

  const { stderr } = await moveBranchRef(home, { branch, from, to }, REFLOG);
  const now = await resolveCommit(home, HEADS + branch);
  if (now === from && isGitLockFileHeld(stderr)) {
    throw new GitCapabilityError(
      'GIT_OPERATION_FAILED',
      `Another Git process holds ${branch}. Nothing was changed.`,
      REF_LOCK_CONTENDED,
    );
  }

  return now === to;
}

async function nameTaken(engine: SpecFlowEngine, name: string): Promise<NameObstacle | undefined> {
  const home = engine.context.project.homeRoot;
  const remote = await projectRemote(engine, await enabledGitPolicy(engine));

  return nameObstacle(home, name, await readBranchNames(home, remote?.name));
}

/** Only when there is no branch of this name: Git compares with the id of no commit. */
async function createBranch(home: string, name: string, commit: string): Promise<boolean> {
  const args = ['update-ref', '-m', REFLOG, HEADS + name, commit, '0'.repeat(commit.length)];
  const { exitCode } = await retryOnGitLockContention(
    () => executeGitMutation(home, args, { outlivesSpecFlow: true }),
    { isContention: isGitLockFileHeld },
  );

  return exitCode === 0;
}

/**
 * Whether the move has touched neither the integration branch nor the files, so it can be forgotten. Not
 * while Git has the lock of the index there, of any age: a checkout that outlived SpecFlow has it before
 * its first file. Asked in the order in which Git goes on, so one that ends meanwhile is seen further on.
 */
export async function isUntouched(
  engine: SpecFlowEngine,
  record: CommitsMoveRecord,
): Promise<boolean> {
  const { branch, to, root } = record;
  if (
    root !== undefined &&
    isCheckout(root) &&
    ((await gitWorkIn(root)).isIndexLocked ||
      (await filesLeftBy(root, record)).moved.length > 0 ||
      (await hasMovedFiles(root, to)))
  ) {
    return false;
  }

  return (await resolveCommit(engine.context.project.homeRoot, HEADS + branch)) !== to;
}

const isCheckout = (root: string): boolean => existsSync(join(root, '.git'));

/** Whether the checkout at `root` is where a move leaves it before its last steps. */
export const hasMovedFiles = async (root: string, to: string): Promise<boolean> =>
  isCheckout(root) && (await isDetachedAt(root, to));

/**
 * The rest of a move that stopped with the files on `to` and HEAD on no branch, or after that.
 * `not-begun`: no file and not the branch has moved, so all the steps are still to do.
 */
async function finishFiles(
  engine: SpecFlowEngine,
  record: CommitsMoveRecord,
): Promise<'done' | 'not-begun' | CommitsMoveObstacle> {
  const home = engine.context.project.homeRoot;
  const { branch, from, to, root } = record;
  // Checked out in another worktree meanwhile, the branch moves there, or not at all.
  if (
    root !== undefined &&
    (await hasMovedFiles(root, to)) &&
    (await checkoutOf(engine, branch)) === undefined
  ) {
    const obstacle =
      (await useHere(engine, record, await checkoutAt(engine, record, root))) ??
      (await whileOnBranch(engine, record, () =>
        obstacleTo(() => finishBranchMove({ root, branch, from, to })),
      ));
    if (obstacle === undefined) {
      return 'done';
    }

    if (await hasMovedFiles(root, to)) {
      return obstacle;
    }
  }

  if ((await resolveCommit(home, HEADS + branch)) !== to) {
    return 'not-begun';
  }

  return (await whileOnBranch(engine, record)) ?? 'done';
}

/**
 * Forgets a move that {@link isUntouched}. The new branch goes only while it is as it was made, nobody
 * has it checked out, and the integration branch has its commits. What is returned keeps the move on
 * record: a lock of Git, or something has moved. A new branch that is gone by then is made again by
 * {@link whileOnBranch}.
 */
async function takeBack(
  engine: SpecFlowEngine,
  record: CommitsMoveRecord,
): Promise<CommitsMoveObstacle | undefined> {
  const { branch, name, from } = record;
  if (!(await isUntouched(engine, record))) {
    return (await lockOf(engine, record)) ?? { reason: 'changed-meanwhile' };
  }

  const home = engine.context.project.homeRoot;
  const [main, made] = await Promise.all([
    resolveCommit(home, HEADS + branch),
    resolveCommit(home, HEADS + name),
  ]);
  if (
    made === from &&
    main !== undefined &&
    (await containsCommit(home, main, from)) &&
    (await checkoutOf(engine, name)) === undefined
  ) {
    await retryOnGitLockContention(
      () =>
        executeGitMutation(home, ['update-ref', '-d', HEADS + name, from], {
          outlivesSpecFlow: true,
        }),
      { isContention: isGitLockFileHeld },
    );
    if ((await resolveCommit(home, HEADS + name)) === from) {
      return (await lockOf(engine, record)) ?? { reason: 'busy' };
    }
  }

  // Git can have begun or ended a checkout since the first look.
  if (!(await isUntouched(engine, record))) {
    return (await lockOf(engine, record)) ?? { reason: 'busy' };
  }

  await removeCommitsMoveRecord(engine.context);

  return undefined;
}
