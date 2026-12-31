import type { SpecFlowEngine } from '../../application';
import { openVersionControl } from '../../version-control';
import { engineCommitRefusal } from '../../version-control/commits/branch-patterns';
import type { GitRemote } from '../../version-control/remote/port';
import {
  claimBlocker,
  withoutHolder,
  resourcesOf,
  type BranchUpdateBlocker,
  type BranchTarget,
} from '../branch-update';
import { assertCheckoutNotHeld } from '../coordination/resources';
import { checkoutBlockers, ownershipBlockers } from './named-branch';

/**
 * Why `branch` (absent: a detached HEAD) of the checkout cannot be pushed now. Document saves and
 * manual commits do not block: a push sends a commit that exists. Reads only; a push asks again
 * under the control lock.
 */
export async function pushBlockers(
  engine: SpecFlowEngine,
  target: BranchTarget,
  remote: GitRemote,
  branch: string | undefined,
): Promise<readonly BranchUpdateBlocker[]> {
  if (branch === undefined) {
    return [
      {
        kind: 'branch-detached',
        summary: 'The checkout is not on a branch.',
        reason: 'Only a branch can be pushed.',
        remedy: 'Check out the Specification branch.',
      },
    ];
  }

  const { integration, policy, named } = target;
  const blockers: BranchUpdateBlocker[] = [];
  if ('missing' in integration) {
    blockers.push({
      kind: 'integration-target-missing',
      summary: 'No integration branch is set.',
      reason: 'SpecFlow does not push that branch, so it must know which one it is.',
      remedy: 'Set git.integrationTargetBranch.',
      repository: integration.missing,
    });
  } else if (branch === integration.branch || branch === policy.integrationTargetBranch) {
    blockers.push({
      kind: 'on-integration-branch',
      summary: named
        ? `${branch} is the integration branch.`
        : `The Specification is on ${branch}.`,
      reason: 'SpecFlow does not push the integration branch.',
      remedy: 'Push it with Git.',
      branch,
    });
  }

  const refusal = engineCommitRefusal(policy.commits, branch);
  if (refusal !== undefined) {
    blockers.push({
      kind: 'branch-protected',
      summary: `${branch} is protected.`,
      reason: `git.commits: ${refusal}.`,
      remedy: 'Push it with Git, or change git.commits.',
      branch,
    });
  }

  if (await openVersionControl(engine).remote.pushesElsewhere(target.root, remote)) {
    blockers.push({
      kind: 'push-target-differs',
      summary: `Git would push to another repository than ${remote.name}.`,
      reason: 'Its push URL is not its fetch URL.',
      remedy: 'Check git remote -v.',
    });
  }

  // The integration branch has the Specifications of every branch merged into it.
  if (named && !blockers.some(({ kind }) => kind === 'on-integration-branch')) {
    blockers.push(...(await ownershipBlockers(engine, target)), ...checkoutBlockers(target));
  }

  const resources = resourcesOf(target, branch);
  const held = await claimBlocker(() => assertCheckoutNotHeld(engine.context, resources), 'push');

  return held === undefined ? blockers : [...blockers, named ? withoutHolder(held) : held];
}
