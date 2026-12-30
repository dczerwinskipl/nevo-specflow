import type { CheckoutGitState } from '@nevo/specflow-contracts/documents';
import { isCommitAsked } from '../read-model';
import type { RepositoryWorkingTree } from './RepositoryView';

/**
 * The working tree from the checkout's Git state, where the branch update status shows no open
 * update (`useMergeWorkingTree`). The Git state itself says whose operation is unfinished, so an older
 * status never sends SpecFlow's own update to Git.
 */
export function checkoutWorkingTree(
  git: Extract<CheckoutGitState, { git: 'on' }> | undefined,
): RepositoryWorkingTree | undefined {
  if (git === undefined) {
    return undefined;
  }

  const uncommitted = git.files.length > 0 || git.incompleteCause !== undefined;
  const agentHolds =
    git.waits.commit === 'agent-working' || git.waits.commit === 'agent-outcome-unknown';
  const asked = isCommitAsked(git) || (git.incompleteCause !== undefined && !agentHolds);

  return {
    state: git.operation?.kind ?? (uncommitted ? 'dirty' : 'clean'),
    count: git.files.length,
    ...(git.operation?.startedBy === 'git' ? { startedInGit: true } : {}),
    ...(uncommitted && !git.operation && !asked ? { calm: true } : {}),
    ...(git.incompleteCause ? { incomplete: true } : {}),
  };
}
