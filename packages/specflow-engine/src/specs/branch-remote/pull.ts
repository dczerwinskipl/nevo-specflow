import type { SpecFlowEngine } from '../../application';
import { GitCapabilityError } from '../../git/errors';
import { executeGitMutation } from '../../git/mutation';
import { withProjectControlLock } from '../../project/control-lock';
import { FilesInTheWayError } from '../../version-control/git/checked-out-branch';
import { publishGitFastForward } from '../../version-control/git/integration';
import { isGitLockFileHeld, retryOnGitLockContention } from '../../version-control/git/ref-locks';
import { remoteBranchRef } from '../../version-control/git/refs';
import {
  aheadBehind,
  attachedBranch,
  branchUpdateError,
  resolveBranchUpdateTarget,
  resolveCommit,
  resourcesForBranchUpdate,
  statusEntries,
  type MergedChange,
} from '../branch-update';
import { disabledIntegrationHooksDirectory } from '../lifecycle/git/scratch-directories';
import { checkoutOf, gitWorkIn, isHeld, refResource, type Checkout } from './checkout';
import { BranchRemoteError } from './errors';
import { enabledGitPolicy, fetchProjectRemote, type RepositoryRemoteState } from './fetch';
import { readTargetRemoteState, type BranchRemoteState } from './state';

/** What a pull did to a local branch. A reason is information: the branch is as it was. */
export type FastForward =
  | { readonly moved: true; readonly from: string; readonly to: string }
  | {
      readonly moved: false;
      readonly reason:
        | 'up-to-date'
        /** The remote has no branch of this name, or the project has no remote. */
        | 'not-on-remote'
        | 'no-local-branch'
        /** The Specification is on the integration branch: that one is pulled for the project. */
        | 'on-integration-branch'
        /** The branch has commits the remote's does not: only a merge brings both together. */
        | 'own-commits'
        /** The checkout has uncommitted files or an unfinished Git operation. */
        | 'dirty'
        /**
         * An agent or another SpecFlow operation holds the branch or its checkout, or it is checked out
         * in a locked worktree whose folder is not there.
         */
        | 'busy';
    }
  /**
   * The remote's branch has files whose place other files of the checkout take: ones Git ignores, or
   * was told not to compare. `paths` names at most 50 of `count`.
   */
  | {
      readonly moved: false;
      readonly reason: 'ignored-file-in-the-way';
      readonly paths: readonly string[];
      readonly count: number;
    };

export interface BranchPullRequest {
  readonly specId: string;
  /** The branch and its commit as the caller saw them. Another one now refuses the pull. */
  readonly branch: string;
  readonly head: string;
  /** See `BranchRemoteReadOptions`: for the state in the answer only. */
  readonly merged?: readonly MergedChange[];
}

export interface IntegrationPullRequest {
  /** The integration branch the caller saw. Another one of the project now refuses the pull. */
  readonly branch: string;
}

export interface BranchPullResult {
  readonly result: FastForward;
  /** A failed fetch is in it: the pull then used the last fetched state. */
  readonly state: BranchRemoteState;
}

export interface IntegrationPullResult {
  readonly branch: string;
  readonly result: FastForward;
  /** A failed fetch is in it: the pull then used the last fetched state. */
  readonly state: RepositoryRemoteState;
}

/** Fetches, then fast-forwards the branch of a Specification's checkout to the remote's. */
export async function pullBranch(
  engine: SpecFlowEngine,
  request: BranchPullRequest,
): Promise<BranchPullResult> {
  const target = await resolveBranchUpdateTarget(engine, request.specId);
  const { remote } = await fetchProjectRemote(engine);
  const { root, workspace, occupants, policy } = target;
  const result = await withProjectControlLock(engine.context, async (): Promise<FastForward> => {
    const [branch, head] = await Promise.all([attachedBranch(root), resolveCommit(root, 'HEAD')]);
    if (remote === null) {
      return { moved: false, reason: 'not-on-remote' };
    }

    if (branch === undefined) {
      return { moved: false, reason: 'no-local-branch' };
    }

    if (branch !== request.branch || head !== request.head) {
      throw new BranchRemoteError('PULL_STALE', 'The branch has changed. Check it and pull again.');
    }

    if (branch === policy.integrationTargetBranch) {
      return { moved: false, reason: 'on-integration-branch' };
    }

    return fastForward(engine, branch, remote.name, {
      root,
      resources: resourcesForBranchUpdate({
        workspaceId: workspace.workspaceId,
        branch,
        occupants: occupants.map((entry) => entry.specId),
      }),
    });
  });

  return {
    result,
    state: await readTargetRemoteState(engine, target, { commits: false, merged: request.merged }),
  };
}

/** The project's integration branch: the only one {@link pullIntegrationBranch} moves. */
export async function readProjectIntegrationBranch(engine: SpecFlowEngine): Promise<string> {
  const { integrationTargetBranch } = await enabledGitPolicy(engine);
  if (integrationTargetBranch === undefined) {
    throw branchUpdateError(
      'BRANCH_UPDATE_UNAVAILABLE',
      'No integration branch is set. Set git.integrationTargetBranch.',
    );
  }

  return integrationTargetBranch;
}

/**
 * Fetches, then fast-forwards the project's local integration branch to the remote's, in the
 * checkout that has it, or its ref alone when none does. A branch a Specification is pinned to is
 * never moved: it may belong to another Specification.
 */
export async function pullIntegrationBranch(
  engine: SpecFlowEngine,
  { branch }: IntegrationPullRequest,
): Promise<IntegrationPullResult> {
  const state = await fetchProjectRemote(engine);
  const result = await withProjectControlLock(engine.context, async () => {
    if ((await readProjectIntegrationBranch(engine)) !== branch) {
      throw new BranchRemoteError(
        'PULL_STALE',
        'The integration branch has changed. Check it and pull again.',
      );
    }

    return fastForward(engine, branch, state.remote?.name, await checkoutOf(engine, branch));
  });

  return { branch, result, state };
}

/**
 * Moves `branch` forward to the remote's, as of the last fetch, or says why not. Local only; the
 * caller holds the control lock. No journal: Git moves the ref last, so a pull killed in the middle
 * leaves `index.lock`, changed files and new untracked ones, and the next one answers `dirty`. The
 * user cleans up: SpecFlow cannot tell those files from the user's own.
 */
async function fastForward(
  engine: SpecFlowEngine,
  branch: string,
  remote: string | undefined,
  checkout: Checkout | undefined,
): Promise<FastForward> {
  const home = engine.context.project.homeRoot;
  const [from, to] = await Promise.all([
    resolveCommit(home, 'refs/heads/' + branch),
    remote === undefined ? undefined : resolveCommit(home, remoteBranchRef(remote, branch)),
  ]);
  if (from === undefined) {
    return { moved: false, reason: 'no-local-branch' };
  }

  if (to === undefined) {
    return { moved: false, reason: 'not-on-remote' };
  }

  const { ahead, behind } = await aheadBehind(home, from, to);
  if (behind === 0) {
    return { moved: false, reason: 'up-to-date' };
  }

  if (ahead > 0) {
    return { moved: false, reason: 'own-commits' };
  }

  if (checkout?.missing || (await isHeld(engine, checkout?.resources ?? [refResource(branch)]))) {
    return { moved: false, reason: 'busy' };
  }

  if (checkout === undefined) {
    await moveRef(home, branch, from, to);
  } else if (await isDirty(checkout.root)) {
    return { moved: false, reason: 'dirty' };
  } else {
    try {
      await publishGitFastForward({
        root: checkout.root,
        expectedTargetCommit: from,
        expectedTargetBranch: branch,
        disabledHooksDirectory: await disabledIntegrationHooksDirectory(engine),
        sourceCommit: to,
      });
    } catch (error) {
      if (error instanceof FilesInTheWayError) {
        const { paths, count } = error;

        return { moved: false, reason: 'ignored-file-in-the-way', paths, count };
      }

      throw error;
    }
  }

  return { moved: true, from, to };
}

async function isDirty(root: string): Promise<boolean> {
  const [entries, { isUnfinished }] = await Promise.all([statusEntries(root), gitWorkIn(root)]);

  return entries.length > 0 || isUnfinished;
}

async function moveRef(home: string, branch: string, from: string, to: string): Promise<void> {
  const args = ['update-ref', '-m', 'pull: Fast-forward', 'refs/heads/' + branch, to, from];
  const { exitCode, stderr } = await retryOnGitLockContention(
    () => executeGitMutation(home, args),
    {
      isContention: isGitLockFileHeld,
    },
  );
  if (exitCode !== 0) {
    throw new GitCapabilityError('GIT_OPERATION_FAILED', refMoveFailure(branch, stderr));
  }
}

/** Why `git update-ref` did not move `branch`, with Git's own line unless the branch just moved. */
export function refMoveFailure(branch: string, stderr: string): string {
  if (stderr.includes(' but expected ')) {
    return `${branch} has changed. Pull again.`;
  }

  const [line] = stderr.trim().split(/\r?\n/u);

  return `${isGitLockFileHeld(stderr) ? `Another Git process holds ${branch}.` : `Git could not move ${branch}.`} ${line!}`.trim();
}
