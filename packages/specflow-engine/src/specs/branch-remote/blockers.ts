import type { SpecFlowEngine } from '../../application';
import { openVersionControl } from '../../version-control';
import { engineCommitRefusal } from '../../version-control/commits/branch-patterns';
import type { GitRemote } from '../../version-control/remote/port';
import {
  claimBlocker,
  resourcesForBranchUpdate,
  type BranchUpdateBlocker,
  type BranchUpdateTarget,
} from '../branch-update';
import { assertCheckoutNotHeld } from '../coordination/resources';

/**
 * Why `branch` (absent: a detached HEAD) of the checkout cannot be pushed now. Document saves and
 * manual commits do not block: a push sends a commit that exists. Reads only; a push asks again
 * under the control lock.
 */
export async function pushBlockers(
  engine: SpecFlowEngine,
  target: BranchUpdateTarget,
  remote: GitRemote,
  branch: string | undefined,
): Promise<readonly BranchUpdateBlocker[]> {
  if (branch === undefined) {
    return [
      {
        kind: 'branch-detached',
        summary: 'The checkout is not on a branch (detached HEAD).',
        reason: 'A push sends a branch.',
        remedy: 'Check out the Specification branch, then push.',
      },
    ];
  }

  const { integration, policy } = target;
  const blockers: BranchUpdateBlocker[] = [];
  if ('missing' in integration) {
    blockers.push({
      kind: 'integration-target-missing',
      summary: 'No integration branch is set for this Specification.',
      reason: 'SpecFlow never pushes the integration branch, so it has to know which one it is.',
      remedy: 'Set git.integrationTargetBranch in the project configuration, then push.',
      repository: integration.missing,
    });
  } else if (branch === integration.branch || branch === policy.integrationTargetBranch) {
    blockers.push({
      kind: 'on-integration-branch',
      summary: `This Specification is on ${branch} itself.`,
      reason: 'SpecFlow does not push an integration branch.',
      remedy: 'Push it with Git yourself, or move the work to a branch of its own.',
      branch,
    });
  }

  const refusal = engineCommitRefusal(policy.commits, branch);
  if (refusal !== undefined) {
    blockers.push({
      kind: 'branch-protected',
      summary: `SpecFlow does not push ${branch}.`,
      reason: `The project configuration protects it (git.commits: ${refusal}).`,
      remedy: 'Push it with Git yourself, or change git.commits.',
      branch,
    });
  }

  if (await openVersionControl(engine).remote.pushesElsewhere(target.root, remote)) {
    blockers.push({
      kind: 'push-target-differs',
      summary: `Git would push to another repository than ${remote.name}.`,
      reason: `The push URL of ${remote.name} is not its fetch URL.`,
      remedy: 'Check "git remote -v" and correct the push URL.',
    });
  }

  const resources = resourcesForBranchUpdate({
    workspaceId: target.workspace.workspaceId,
    branch,
    occupants: target.occupants.map((entry) => entry.specId),
  });
  const held = await claimBlocker(() => assertCheckoutNotHeld(engine.context, resources), 'push');

  return held === undefined ? blockers : [...blockers, held];
}
