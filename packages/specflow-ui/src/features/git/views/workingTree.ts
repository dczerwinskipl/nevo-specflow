import type { CheckoutGitState } from '@nevo/specflow-contracts/documents';
import type { RepositoryWorkingTree } from './RepositoryView';

/**
 * The working tree from the checkout's Git state, while SpecFlow has no branch update open: a merge
 * in progress there was started in Git, so only Git finishes or aborts it.
 */
export function checkoutWorkingTree(
  git: Extract<CheckoutGitState, { git: 'on' }> | undefined,
): RepositoryWorkingTree | undefined {
  if (git === undefined) {
    return undefined;
  }

  return {
    state: git.merging ? 'merge' : git.files.length > 0 || git.incomplete ? 'dirty' : 'clean',
    count: git.files.length,
    ...(git.merging ? { startedInGit: true } : {}),
    ...(git.incomplete ? { incomplete: true } : {}),
  };
}
