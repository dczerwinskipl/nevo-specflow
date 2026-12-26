import { GitCapabilityError } from '../../git/errors';
import { remoteBranchOf } from '../git/refs';
import { findRemoteBranch, readProjectRemote } from '../remote/branches';
import type { GitWorktreePolicy } from './policy';

const HOME_HEAD = 'HEAD';

/**
 * The ref a new worktree starts from when the project sets no `git.worktrees.baseRef`: its
 * integration branch on the remote, as of the last fetch, else the Project Home's `HEAD` (ADR 0044).
 */
export async function defaultBaseRef(root: string, policy: GitWorktreePolicy): Promise<string> {
  const integration = policy.integrationTargetBranch;
  const published =
    integration === undefined ? undefined : await findRemoteBranch(root, integration, integration);

  return published?.ref ?? HOME_HEAD;
}

/** Refuses a base on another remote than the project's: SpecFlow never fetches that one. */
export async function requireProjectRemote(
  root: string,
  policy: GitWorktreePolicy,
  baseRef: string,
): Promise<void> {
  const remote = remoteBranchOf(baseRef)?.remote;
  if (
    remote !== undefined &&
    remote !== (await readProjectRemote(root, policy.integrationTargetBranch))?.name
  ) {
    throw new GitCapabilityError(
      'BASE_REF_NOT_FOUND',
      `Base reference names ${remote}, which is not the remote of this project.`,
    );
  }
}
