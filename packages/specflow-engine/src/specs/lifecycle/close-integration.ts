import type { WorkspaceRegistration } from '../../project/workspace/registry/types';
import {
  defaultIntegration,
  type GitIntegration,
  type GitWorktreePolicy,
} from '../../version-control/worktrees/policy';
import { integrationBranchOf } from '../integration-branch';

/**
 * How a Close brings the Specification of a checkout into its integration branch, in a project that
 * uses Git. `no-remote`: the project wants a pull request and has no remote to open it on.
 *
 * Only a worktree that goes into the project's own integration branch can use a pull request. Work in
 * the main folder is on that branch already, so there is nothing to propose; a worktree pinned to
 * another branch goes into that one, here.
 *
 * `hasRemote` is what Git says (`readProjectRemote`), not the Git host: a remote may have no host.
 */
export function closeIntegration(
  policy: GitWorktreePolicy,
  workspace: WorkspaceRegistration,
  hasRemote: boolean,
): GitIntegration | 'no-remote' {
  const destination = integrationBranchOf(workspace, policy)?.branch;
  if (workspace.kind === 'primary' || destination !== policy.integrationTargetBranch) {
    return 'local';
  }

  const integration = policy.integration ?? defaultIntegration(hasRemote);

  return integration === 'pull-request' && !hasRemote ? 'no-remote' : integration;
}
