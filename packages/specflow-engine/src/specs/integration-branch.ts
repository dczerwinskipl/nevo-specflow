import type { WorkspaceRegistration } from '../project/workspace/registry/types';
import { refCommit } from '../version-control/git/ref-commit';
import { remoteBranchRef } from '../version-control/git/refs';
import { findRemoteBranch } from '../version-control/remote/branches';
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
 * whether the branch exists is not checked. Without a `workspace`, a checkout SpecFlow does not know or
 * none, it is the project's.
 */
export function integrationBranchOf(
  workspace: WorkspaceRegistration | undefined,
  policy: GitWorktreePolicy,
): IntegrationBranch | undefined {
  const pinned =
    workspace?.kind === 'linked' ? workspace.integrationDestination?.branch : undefined;
  if (pinned !== undefined) {
    return { branch: pinned, source: 'pinned' };
  }

  return policy.integrationTargetBranch !== undefined
    ? { branch: policy.integrationTargetBranch, source: 'configured' }
    : undefined;
}

/** An integration branch with the tip SpecFlow compares with and merges. */
export interface ResolvedIntegrationBranch extends IntegrationBranch {
  /** The remote the tip was read from; absent: the local branch. */
  readonly remote?: string;
  /** Absent: neither the remote nor this repository has the branch. */
  readonly commit?: string;
}

/**
 * The project's integration branch on its remote as of the last fetch, else the local branch
 * (ADR 0044): what others see decides, not a local branch that may be behind or hold commits of its
 * own. Any other branch a checkout is pinned to (another Specification's) is the local one: its
 * commits are made here, and Close merges into it here.
 */
export async function resolveIntegrationBranch(
  root: string,
  integration: IntegrationBranch,
  policy: GitWorktreePolicy,
): Promise<ResolvedIntegrationBranch> {
  const { branch, source } = integration;
  const published =
    branch === policy.integrationTargetBranch
      ? await findRemoteBranch(root, branch, branch)
      : undefined;
  if (published !== undefined) {
    return { branch, source, remote: published.remote, commit: published.commit };
  }

  const commit = await integrationTip(root, { branch });

  return { branch, source, ...(commit !== undefined ? { commit } : {}) };
}

type NamedIntegrationBranch = Pick<ResolvedIntegrationBranch, 'branch' | 'remote'>;

/** The current tip of an integration branch resolved before. */
export function integrationTip(
  root: string,
  integration: NamedIntegrationBranch,
): Promise<string | undefined> {
  return refCommit(
    root,
    integration.remote !== undefined
      ? remoteBranchRef(integration.remote, integration.branch)
      : 'refs/heads/' + integration.branch,
  );
}

/** How a merged branch is named to people: `origin/main`, or `main` for a local one. */
export const integrationName = (integration: NamedIntegrationBranch): string =>
  integration.remote !== undefined
    ? `${integration.remote}/${integration.branch}`
    : integration.branch;
