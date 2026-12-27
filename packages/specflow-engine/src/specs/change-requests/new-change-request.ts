import type { SpecFlowEngine } from '../../application';
import { runReadRequest } from '../../project/request-verification-memo';
import { remoteBranchRef } from '../../version-control/git/refs';
import { readTargetRemoteState } from '../branch-remote';
import {
  attachedBranch,
  containsCommit,
  resolveBranchUpdateTarget,
  resolveCommit,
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

    const notInBranch = await mergesNotIn(root, head, integration, merged);
    if (notInBranch.length > 0) {
      const hasNewWork = await Promise.all(
        notInBranch.map(({ headCommit }) => changesCode(root, headCommit, head)),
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

/** The change requests merged from the branch `head` whose merge it does not have yet. */
async function mergesNotIn(
  root: string,
  head: string,
  integration: string,
  merged: readonly MergedChange[],
): Promise<readonly MergedChange[]> {
  const missing = await Promise.all(
    merged.map(
      async ({ base, headCommit, mergeCommit }) =>
        base === integration &&
        (await containsCommit(root, head, headCommit)) &&
        !(await containsCommit(root, head, mergeCommit)),
    ),
  );

  return merged.filter((_, index) => missing[index]);
}
