import type { SpecFlowEngine } from '../../application';
import { withProjectControlLock } from '../../project/control-lock';
import { openVersionControl } from '../../version-control';
import { executeGitMutation } from '../../git/mutation';
import { executeGit } from '../../git/process';
import { remoteBranchRef } from '../../version-control/git/refs';
import type { GitRemote, RemoteFailure } from '../../version-control/remote/port';
import {
  aheadBehind,
  resolveBranchUpdateTarget,
  resolveCommit,
  type BranchTarget,
  type MergedChange,
} from '../branch-update';
import { whilePushing } from './activity';
import { pushBlockers } from './blockers';
import { BranchRemoteError } from './errors';
import { fetchProjectRemote, projectRemote } from './fetch';
import { readTargetRemoteState, type BranchRemoteState } from './state';
import { readBranchNow, refOf, targetNow, type SeenBranch } from './written-branch';

/** Another branch or commit now refuses the push. */
export interface BranchPushRequest extends SeenBranch {
  /** Confirms the first push: it creates the branch on the remote, for everyone who reads it. */
  readonly publish?: boolean;
  /** See `BranchRemoteReadOptions`: for the state in the answer only. */
  readonly merged?: readonly MergedChange[];
}

export interface BranchPushResult {
  /** `false`: the remote's branch already had the commit, and nothing was sent. */
  readonly pushed: boolean;
  readonly commit: string;
  readonly state: BranchRemoteState;
}

/**
 * Sends the branch to the branch of the same name on the project's remote (ADR 0044). The
 * preconditions are read under the control lock; the network is used after it is released, on the
 * commit pinned there, so work that starts meanwhile is neither sent nor disturbed. There is no
 * journal: the remote says whether a push arrived, also after a timeout, and repeating it is safe.
 */
export async function pushBranch(
  engine: SpecFlowEngine,
  request: BranchPushRequest,
): Promise<BranchPushResult> {
  const target = await resolveBranchUpdateTarget(engine, refOf(request));
  const remote = await projectRemote(engine, target.policy);
  if (remote === undefined) {
    throw new BranchRemoteError('PUSH_NO_REMOTE', 'The project has no Git remote.');
  }

  return whilePushing(
    target,
    () => push(engine, target, remote, request),
    () => new BranchRemoteError('PUSH_BUSY', 'The branch is being pushed already.'),
  );
}

const NOT_REACHED: Readonly<Record<RemoteFailure['kind'], (remote: string) => string>> = {
  unreachable: (remote) => `Cannot reach ${remote}.`,
  auth: (remote) => `Git has no access to ${remote}. Sign in and push again.`,
  timeout: (remote) => `${remote} did not answer in time.`,
  other: (remote) => `Fetching from ${remote} failed.`,
};

async function push(
  engine: SpecFlowEngine,
  target: BranchTarget,
  remote: GitRemote,
  request: BranchPushRequest,
): Promise<BranchPushResult> {
  const { root } = target;
  const state = async () =>
    readTargetRemoteState(engine, await targetNow(engine, target), {
      commits: false,
      merged: request.merged,
    });
  const { branch, commit, folder } = await pinCommit(engine, target, remote);
  if (branch !== request.branch || commit !== request.head) {
    throw new BranchRemoteError('PUSH_STALE', 'The branch has changed. Check it and push again.', {
      state: await state(),
    });
  }

  const published = remoteBranchRef(remote.name, branch);

  const fetched = await fetchProjectRemote(engine, { fresh: true });
  const unreachable = fetched.remote === null ? undefined : fetched.fetch?.failure;
  if (unreachable !== undefined) {
    throw new BranchRemoteError('PUSH_FAILED', NOT_REACHED[unreachable.kind](remote.name), {
      failure: unreachable,
      state: await state(),
    });
  }

  const theirs = await resolveCommit(root, published);
  if (theirs === undefined && request.publish !== true) {
    throw new BranchRemoteError(
      'PUSH_CONFIRMATION_REQUIRED',
      `The branch is not on ${remote.name} yet. Confirm with "publish" to create it there.`,
      { state: await state() },
    );
  }

  const sides = theirs === undefined ? undefined : await aheadBehind(root, commit, theirs);
  if (sides !== undefined && sides.behind > 0) {
    throw movedOnRemote(remote.name, await state());
  }

  if (sides?.ahead === 0) {
    return { pushed: false, commit, state: await state() };
  }

  const result = await openVersionControl(engine).remote.push(folder, remote, { commit, branch });
  if (result.kind === 'refused') {
    const hook = result.by === 'pre-push-hook';

    throw new BranchRemoteError(
      'PUSH_REFUSED',
      hook ? 'The pre-push hook stopped the push.' : `${remote.name} refused the push.`,
      { refusedBy: result.by, detail: result.detail, state: await state() },
    );
  }

  // Git does not update the remote-tracking ref for every configured refspec.
  const refreshed = () => fetchProjectRemote(engine, { fresh: true });
  const pushed = async (): Promise<BranchPushResult> => ({
    pushed: true,
    commit,
    // The remote has the commit: nothing that fails from here on may hide it.
    state: await trackBranch(root, branch, published)
      .then(state)
      .catch(() => ({ remote, blockers: [] })),
  });
  if (result.kind === 'pushed') {
    await refreshed().catch(() => undefined);

    return pushed();
  }

  // A push that ran out of time may have arrived.
  await refreshed();
  if (await holds(root, published, commit)) {
    return pushed();
  }

  if (result.kind === 'non-fast-forward') {
    throw movedOnRemote(remote.name, await state());
  }

  throw notPushed(remote.name, result.failure, await state());
}

/** The branch and its commit at a moment when nothing blocks a push. */
function pinCommit(
  engine: SpecFlowEngine,
  resolved: BranchTarget,
  remote: GitRemote,
): Promise<{
  readonly branch: string;
  readonly commit: string | undefined;
  /** Where Git pushes from: a `pre-push` hook looks at the files there, so those of the branch. */
  readonly folder: string;
}> {
  return withProjectControlLock(engine.context, async () => {
    const { target, branch, commit } = await readBranchNow(engine, resolved);
    const blockers = await pushBlockers(engine, target, remote, branch);
    if (branch === undefined || blockers.length > 0) {
      throw new BranchRemoteError('PUSH_BLOCKED', 'The branch cannot be pushed now.', {
        blockers,
      });
    }

    return { branch, commit, folder: target.named?.checkout?.root ?? target.root };
  });
}

function movedOnRemote(remote: string, state: BranchRemoteState): BranchRemoteError {
  return new BranchRemoteError('PUSH_REJECTED', `${remote} has new commits. Pull them first.`, {
    state,
  });
}

function notPushed(
  remote: string,
  failure: RemoteFailure,
  state: BranchRemoteState,
): BranchRemoteError {
  const unverified = state.remote !== null && state.fetch?.failure !== undefined;
  if (failure.kind === 'auth') {
    return new BranchRemoteError('PUSH_FAILED', NOT_REACHED.auth(remote), { failure, state });
  }

  const message = unverified
    ? `The push failed, and ${remote} cannot be asked whether it arrived. Fetch to see.`
    : `The push to ${remote} failed.`;

  return new BranchRemoteError('PUSH_FAILED', message, { failure, state });
}

async function holds(root: string, ref: string, commit: string): Promise<boolean> {
  const theirs = await resolveCommit(root, ref);

  return theirs !== undefined && (await aheadBehind(root, commit, theirs)).ahead === 0;
}

/** Lets plain Git and editors show the pushed branch as tracked. A choice the user made stays. */
async function trackBranch(root: string, branch: string, published: string): Promise<void> {
  const tracked = await executeGit(root, ['config', '--get', `branch.${branch}.merge`]);
  if (tracked.exitCode === 1) {
    await executeGitMutation(root, [
      'branch',
      '--quiet',
      `--set-upstream-to=${published}`,
      branch,
    ]).catch(() => undefined);
  }
}
