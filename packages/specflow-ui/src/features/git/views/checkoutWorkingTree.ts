import type { CheckoutGitState } from '@nevo/specflow-contracts/documents';
import type { RepositoryWorkingTree } from './RepositoryView';

/**
 * The working tree from the checkout's Git state, where the branch update status shows no open
 * update (`useMergeWorkingTree`). The Git state itself says whose merge is unfinished, so an older
 * status never sends SpecFlow's own update to Git.
 */
export function checkoutWorkingTree(
  git: Extract<CheckoutGitState, { git: 'on' }> | undefined,
): RepositoryWorkingTree | undefined {
  if (git === undefined) {
    return undefined;
  }

  return {
    state:
      git.operation?.kind === 'merge'
        ? 'merge'
        : git.files.length > 0 || git.incomplete
          ? 'dirty'
          : 'clean',
    count: git.files.length,
    ...(git.operation?.kind === 'merge' && git.operation.startedBy === 'git'
      ? { startedInGit: true }
      : {}),
    ...(git.incomplete ? { incomplete: true } : {}),
  };
}
