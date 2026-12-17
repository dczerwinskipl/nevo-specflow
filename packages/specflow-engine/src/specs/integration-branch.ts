import type { WorkspaceRegistration } from '../project/workspace/registry/types';
import type { GitWorktreePolicy } from '../version-control/worktrees/policy';

/** An integration branch and where it is named: pinned on the checkout, or the project's. */
export interface IntegrationBranch {
  readonly branch: string;
  readonly source: 'pinned' | 'configured';
}

/**
 * The integration branch of a checkout in Close's order (ADR 0038 D1): the pinned
 * `integrationDestination` of a linked workspace, else `git.integrationTargetBranch` of the policy;
 * `undefined` when neither names one (never `main` assumed). Registration and configuration only:
 * whether the branch exists is not checked.
 */
export function integrationBranchOf(
  workspace: WorkspaceRegistration,
  policy: GitWorktreePolicy,
): IntegrationBranch | undefined {
  const pinned = workspace.kind === 'linked' ? workspace.integrationDestination?.branch : undefined;
  if (pinned !== undefined) {
    return { branch: pinned, source: 'pinned' };
  }

  return policy.integrationTargetBranch !== undefined
    ? { branch: policy.integrationTargetBranch, source: 'configured' }
    : undefined;
}
