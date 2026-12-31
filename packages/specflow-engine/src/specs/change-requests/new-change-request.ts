import type { SpecFlowEngine } from '../../application';
import { withScratchObjects } from '../../git/scratch-objects';
import { runReadRequest } from '../../project/request-verification-memo';
import { remoteBranchRef } from '../../version-control/git/refs';
import { isOffLimits, readTargetRemoteState } from '../branch-remote';
import {
  attachedBranchOf,
  changeSameFile,
  containsCommit,
  hasHead,
  isAncestor,
  isObjectId,
  OUTSIDE_RECORDS,
  partHere,
  resolveBranchUpdateTarget,
  resolveCommit,
  type BranchRef,
  type MergedChange,
} from '../branch-update';
import { SPECIFICATION_ROOT } from '../repository';
import { ownBranch } from './branches';
import { changesCode, hasCodeCommits, type CountedPaths } from './records';

/**
 * Whether a new change request of the branch makes sense now. `agent-working`: it has to be pushed
 * first, and a push waits for the agent. `update-first`: it does not have the merge of an earlier one
 * yet, and it has new work or that cannot be told, so a new one would show the merged changes again.
 * `pull-first`: the remote's branch has commits that are not here, and the host would propose them
 * too. `nothing-new`: neither it nor the remote's branch has code, or none after the merged one.
 */
export type NewChangeRequest =
  'available' | 'agent-working' | 'update-first' | 'pull-first' | 'nothing-new';

/** A branch whose code can be proposed to its integration branch, as of the last fetch. */
export interface ProposedBranch {
  readonly root: string;
  readonly branch: string;
  readonly head: string;
  /** The integration branch: what it is proposed to. */
  readonly base: string;
  /** The commit of `base` on the remote. */
  readonly baseCommit: string;
  /** Absent: the remote has every commit. */
  readonly push?: ChangeRequestPush;
}

/** What has to be pushed before a change request can show it. */
export interface ChangeRequestPush {
  /** `new-branch`: the push creates the branch on the remote. */
  readonly kind: 'new-branch' | 'commits';
  /** Commits that neither a branch of the remote nor a merged change request has. */
  readonly commits: number;
}

/**
 * `undefined`: the branch is none of its own (also while it is rebased, as its commits are being
 * rewritten), there is no remote to compare with, or a push could not send it. `merged`: the merged
 * change requests of the branch, as the host process read them. Whether one is open already is for
 * the caller to know. A pure read as of the last fetch; refuses as {@link resolveBranchUpdateTarget}.
 * For a branch by its name `undefined` also when SpecFlow does not write to it, and SpecFlow's records are
 * files as any other.
 */
export async function readNewChangeRequest(
  engine: SpecFlowEngine,
  ref: BranchRef,
  merged: readonly MergedChange[],
): Promise<NewChangeRequest | undefined> {
  const found = await readProposedBranch(engine, ref, merged);

  return typeof found === 'object' ? 'available' : found;
}

/** {@link readNewChangeRequest} with the branch when it is `available`. */
export function readProposedBranch(
  engine: SpecFlowEngine,
  ref: BranchRef,
  merged: readonly MergedChange[],
): Promise<ProposedBranch | Exclude<NewChangeRequest, 'available'> | undefined> {
  return runReadRequest(async () => {
    const target = await resolveBranchUpdateTarget(engine, ref);
    const { root, policy } = target;
    const counted: CountedPaths = target.named ? ['.'] : OUTSIDE_RECORDS;
    const integration = 'missing' in target.integration ? undefined : target.integration.branch;
    const [branch, state] = await Promise.all([
      attachedBranchOf(target),
      readTargetRemoteState(engine, target, { commits: false, merged }),
    ]);
    if (
      integration === undefined ||
      branch === undefined ||
      ownBranch(branch, integration, policy) === undefined ||
      state.remote === null ||
      state.branch === undefined ||
      (target.named &&
        (target.named.checkout?.worktree.rebasing === true || isOffLimits(state.blockers)))
    ) {
      return undefined;
    }

    const { head, outgoing } = state.branch;
    const isBehind = state.branch.state === 'to-pull' || state.branch.state === 'diverged';
    const published = remoteBranchRef(state.remote.name, branch);
    const baseCommit = await resolveCommit(root, remoteBranchRef(state.remote.name, integration));
    if (baseCommit === undefined) {
      return undefined;
    }

    const withoutOwnCode = async () =>
      isBehind &&
      (await hasCodeElsewhere(root, published, { head, integration, baseCommit, merged }, counted))
        ? 'pull-first'
        : 'nothing-new';

    const notInBranch = await withScratchObjects(root, () =>
      mergedWithoutHistory(
        root,
        { head, integration, baseCommit, merged },
        target.named ? () => false : isRecord,
      ),
    );
    if (notInBranch === 'unknown') {
      return 'update-first';
    }

    if (notInBranch.length > 0) {
      const hasNewWork = await Promise.all(
        notInBranch.map((last) => changesCode(root, last, head, counted)),
      );

      return hasNewWork.every(Boolean) ? 'update-first' : withoutOwnCode();
    }

    if (!(await changesCode(root, baseCommit, head, counted))) {
      return withoutOwnCode();
    }

    const proposed = { root, branch, head, base: integration, baseCommit };
    if (state.branch.state === 'in-sync') {
      return proposed;
    }

    if (isBehind) {
      return 'pull-first';
    }

    const [blocker, ...others] = state.blockers;
    if (blocker === undefined) {
      return {
        ...proposed,
        push: {
          kind: state.branch.state === 'unpublished' ? 'new-branch' : 'commits',
          commits: outgoing.code + outgoing.records,
        },
      };
    }

    return others.length === 0 && blocker.kind === 'agent-turn' ? 'agent-working' : undefined;
  });
}

/** What is known of a branch: its commit here, and what is in its integration branch. */
interface Known {
  readonly head: string;
  /** The name of the integration branch, and its commit on the remote. */
  readonly integration: string;
  readonly baseCommit: string;
  readonly merged: readonly MergedChange[];
}

/**
 * Whether `published`, the branch on the remote, has code that neither the branch here, the
 * integration branch nor a merged change request has: work somebody pushed from elsewhere.
 */
export async function hasCodeElsewhere(
  root: string,
  published: string,
  { head, integration, baseCommit, merged }: Known,
  counted?: CountedPaths,
): Promise<boolean> {
  const heads = await Promise.all(
    merged.map(async (change) =>
      change.base === integration && (await hasHead(root, change)) ? [change.headCommit] : [],
    ),
  );

  return hasCodeCommits(root, published, [head, baseCommit, ...heads.flat()], counted);
}

/**
 * The last commit of each change request squashed or rebased from the branch whose merge the branch
 * does not have yet, or that was not fetched. After a merge commit the host itself sees what is new.
 * `unknown`: the commits of one are not here, as the host can merge what somebody added there, or the
 * branch rewrote them and none of its commits is only what was merged.
 */
async function mergedWithoutHistory(
  root: string,
  { head, integration, baseCommit, merged }: Known,
  isRecord: (path: string) => boolean,
): Promise<readonly string[] | 'unknown'> {
  const found = await Promise.all(
    merged.map(async (change) => {
      const { base, mergeCommit } = change;
      if (base !== integration || (await containsCommit(root, head, mergeCommit))) {
        return [];
      }

      if (!(await hasHead(root, change))) {
        return 'unknown';
      }

      const part = await partHere(root, { head, integration: baseCommit, isRecord }, change);
      if (part === 'unsure') {
        return 'unknown';
      }

      if (part === undefined) {
        return [];
      }

      const last = part.commit;

      const merge = isObjectId(mergeCommit) ? await resolveCommit(root, mergeCommit) : undefined;
      // Of what was merged after that commit the branch can have a copy, which Git takes for new work.
      const isSeenByGit =
        merge !== undefined &&
        (await isAncestor(root, last, merge)) &&
        !(await changeSameFile(
          root,
          [last, head],
          [last, change.headCommit],
          (path) => !isRecord(path),
        ));

      return isSeenByGit ? [] : [last];
    }),
  );

  return found.includes('unknown') ? 'unknown' : found.flat();
}

const isRecord = (path: string) => path.startsWith(`${SPECIFICATION_ROOT}/`);
