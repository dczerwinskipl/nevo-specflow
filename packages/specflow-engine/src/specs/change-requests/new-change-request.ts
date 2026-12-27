import type { SpecFlowEngine } from '../../application';
import { runReadRequest } from '../../project/request-verification-memo';
import { remoteBranchRef } from '../../version-control/git/refs';
import { readTargetRemoteState } from '../branch-remote';
import {
  attachedBranch,
  containsCommit,
  isAncestor,
  isObjectId,
  resolveBranchUpdateTarget,
  resolveCommit,
  sharedPart,
  type MergedChange,
} from '../branch-update';
import { ownBranch } from './branches';
import { changesCode } from './records';

/**
 * Whether a new change request of the branch makes sense now. `agent-working`: it has to be pushed
 * first, and a push waits for the agent. `update-first`: it has new work after a merged one and not
 * yet the merge, so a new one would show the merged changes again.
 */
export type NewChangeRequest = 'available' | 'agent-working' | 'update-first';

/**
 * `undefined`: there is nothing to propose, or a push could not send it. `merged`: the merged change
 * requests of the branch, as the host process read them. Whether one is open already is for the
 * caller to know. A pure read as of the last fetch; refuses as {@link resolveBranchUpdateTarget}.
 */
export function readNewChangeRequest(
  engine: SpecFlowEngine,
  specId: string,
  merged: readonly MergedChange[],
): Promise<NewChangeRequest | undefined> {
  return runReadRequest(async () => {
    const target = await resolveBranchUpdateTarget(engine, specId);
    const { root, policy } = target;
    const integration = 'missing' in target.integration ? undefined : target.integration.branch;
    const [branch, state] = await Promise.all([
      attachedBranch(root),
      readTargetRemoteState(engine, target, { commits: false, merged }),
    ]);
    if (
      integration === undefined ||
      ownBranch(branch, integration, policy) === undefined ||
      state.remote === null ||
      state.branch === undefined ||
      state.branch.state === 'diverged'
    ) {
      return undefined;
    }

    const { head } = state.branch;
    const base = await resolveCommit(root, remoteBranchRef(state.remote.name, integration));
    if (base === undefined) {
      return undefined;
    }

    const notInBranch = await mergedWithoutHistory(root, head, integration, merged);
    if (notInBranch.length > 0) {
      const hasNewWork = await Promise.all(
        notInBranch.map((last) => changesCode(root, last, head)),
      );

      return hasNewWork.every(Boolean) ? 'update-first' : undefined;
    }

    if (!(await changesCode(root, base, head))) {
      return undefined;
    }

    const isPushed = state.branch.state === 'in-sync' || state.branch.state === 'to-pull';
    const [blocker, ...others] = isPushed ? [] : state.blockers;
    if (blocker === undefined) {
      return 'available';
    }

    return others.length === 0 && blocker.kind === 'agent-turn' ? 'agent-working' : undefined;
  });
}

/**
 * The last commit of each change request squashed or rebased from the branch whose merge the branch
 * does not have yet, or that was not fetched. After a merge commit the host itself sees what is new.
 */
async function mergedWithoutHistory(
  root: string,
  head: string,
  integration: string,
  merged: readonly MergedChange[],
): Promise<readonly string[]> {
  const found = await Promise.all(
    merged.map(async (change) => {
      const { base, mergeCommit } = change;
      if (base !== integration || (await containsCommit(root, head, mergeCommit))) {
        return [];
      }

      const last = await sharedPart(root, head, change);
      const merge = isObjectId(mergeCommit) ? await resolveCommit(root, mergeCommit) : undefined;
      const isSeenByGit =
        last !== undefined && merge !== undefined && (await isAncestor(root, last, merge));

      return last === undefined || isSeenByGit ? [] : [last];
    }),
  );

  return found.flat();
}
