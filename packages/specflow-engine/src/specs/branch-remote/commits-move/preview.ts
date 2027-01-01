import type { SpecFlowEngine } from '../../../application';
import { runReadRequest } from '../../../project/request-verification-memo';
import { remoteBranchRef } from '../../../version-control/git/refs';
import { aheadBehind, listCommits, resolveCommit, type BranchCommit } from '../../branch-update';
import { enabledGitPolicy, projectRemote } from '../fetch';
import { readProjectIntegrationBranch } from '../pull';
import { REMOTE_COMMITS_MAX } from '../state';
import {
  hasMovedFiles,
  isIntegrationBranch,
  isUntouched,
  lockOf,
  type CommitsMoveObstacle,
} from './move';
import { proposeName, readBranchNames } from './name';
import { checkoutAt, placeOf, useHere } from './place';
import { readCommitsMoveRecord, type CommitsMove, type CommitsMoveRecord } from './record';

/** What a move of the commits would do now, as of the last fetch. */
export interface CommitsMovePreview {
  readonly branch: string;
  /** Absent: there is no local branch of this name. */
  readonly head?: string;
  /** Where the branch goes back to; absent: no remote, or it has no branch of this name. */
  readonly target?: { /** `origin/main` */ readonly ref: string; readonly head: string };
  /** The commits that move, and the ones of the remote that the branch gets. */
  readonly ahead: number;
  readonly behind: number;
  /** The newest of the `ahead` commits, at most {@link REMOTE_COMMITS_MAX}. */
  readonly commits: readonly BranchCommit[];
  /** For the new branch; absent: nothing to name, or no free name was found. */
  readonly name?: string;
  /**
   * A move of these commits to `name` stopped before its end: the same request finishes it. `head` and
   * `target` are the ones it began with, and the branch may be at either of them.
   */
  readonly interrupted?: true;
  /**
   * How many Specifications these commits archive. In the checkout of the branch they are active again
   * until the new branch is merged and pulled. Absent: none, or not known because of `obstacle` or of
   * files that an interrupted move has moved already.
   */
  readonly activeAgain?: number;
  /**
   * What stops the move now. That a file Git ignores is in the way shows only when Git moves the files,
   * and a name is checked with the request.
   */
  readonly obstacle?: CommitsMoveObstacle;
}

/** A read without network. */
export function previewCommitsMove(engine: SpecFlowEngine): Promise<CommitsMovePreview> {
  return runReadRequest(async () => {
    const home = engine.context.project.homeRoot;
    const integration = await readProjectIntegrationBranch(engine);
    const [recorded, remote] = await Promise.all([
      readCommitsMoveRecord(engine.context),
      enabledGitPolicy(engine).then((policy) => projectRemote(engine, policy)),
    ]);
    // A request for another integration branch forgets a move that has touched nothing.
    const record =
      recorded && recorded.branch !== integration && (await isUntouched(engine, recorded))
        ? undefined
        : recorded;
    const branch = record?.branch ?? integration;
    const [head, targetHead] = record
      ? [record.from, record.to]
      : await Promise.all([
          resolveCommit(home, 'refs/heads/' + branch),
          remote && resolveCommit(home, remoteBranchRef(remote.name, branch)),
        ]);
    const target =
      targetHead === undefined
        ? undefined
        : { ref: remote ? `${remote.name}/${branch}` : branch, head: targetHead };
    const known = {
      branch,
      ...(head !== undefined ? { head } : {}),
      ...(target ? { target } : {}),
    };
    if (head === undefined || target === undefined) {
      const reason = target === undefined ? 'not-on-remote' : 'no-local-branch';

      return { ...known, ahead: 0, behind: 0, commits: [], obstacle: { reason } };
    }

    const { ahead, behind } = await aheadBehind(home, head, target.head);
    if (ahead === 0) {
      return { ...known, ahead, behind, commits: [], obstacle: { reason: 'nothing-to-move' } };
    }

    const commits = await listCommits(home, [`${target.head}..${head}`], {
      limit: REMOTE_COMMITS_MAX,
      occupants: [],
    });
    const name =
      record?.name ??
      (remote && proposeName(commits[0]!, await readBranchNames(home, remote.name)));
    const move = { branch, name: name ?? '', from: head, to: target.head };
    const { obstacle, activeAgain } = await stateNow(engine, move, record);

    return {
      ...known,
      ahead,
      behind,
      commits,
      ...(name !== undefined ? { name } : {}),
      ...(record ? { interrupted: true } : {}),
      ...(activeAgain !== undefined ? { activeAgain } : {}),
      ...(obstacle ? { obstacle } : {}),
    };
  });
}

async function stateNow(
  engine: SpecFlowEngine,
  move: CommitsMove,
  record: CommitsMoveRecord | undefined,
): Promise<{ readonly obstacle?: CommitsMoveObstacle; readonly activeAgain?: number }> {
  // The settings name another integration branch now, and this move waits until they do not. One that has
  // touched nothing is forgotten as soon as its lock is gone.
  if (!(await isIntegrationBranch(engine, move.branch))) {
    return {
      obstacle: (record && (await lockOf(engine, record))) ?? { reason: 'changed-meanwhile' },
    };
  }

  // Only the rest is to do there: the branch and HEAD.
  if (record?.root !== undefined && (await hasMovedFiles(record.root, move.to))) {
    const obstacle = await useHere(engine, move, await checkoutAt(engine, move, record.root));

    return obstacle ? { obstacle } : {};
  }

  return placeOf(engine, move, { isInterrupted: record !== undefined });
}
