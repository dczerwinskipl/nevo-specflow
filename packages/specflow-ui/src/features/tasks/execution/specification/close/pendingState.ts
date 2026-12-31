import type { CloseCleanup } from '@nevo/specflow-contracts/specs';
import type { CloseOperation } from '../../api';

/**
 * What a Close that is not finished left to do, the same in the dialog and on the Overview:
 * - `not-merged`: the branch waits for its merge;
 * - `worktree-left`: merged; only the worktree is left to remove. After an archive whose merge was
 *   refused it is a new Worktree Close that removes it, and it merges nothing;
 * - `worktree-in-use`: the same, and another program holds the folder;
 * - `worktree-stays`: closed, and SpecFlow cannot or will not remove the worktree;
 * - `interrupted`: it stopped on its way, and whether anything is merged is not known or does not
 *   apply. It never speaks of a merge.
 */
export type PendingState =
  'not-merged' | 'worktree-left' | 'worktree-in-use' | 'worktree-stays' | 'interrupted';

/** Whether SpecFlow removes the worktree right now: nothing has stopped the removal, and nobody is asked. */
export const isRemovingWorktree = (operation: CloseOperation): boolean =>
  operation.status === 'cleanup-pending' &&
  'closing' in operation &&
  operation.closing !== undefined &&
  operation.closing.cleanup === undefined;

export function pendingStateOf(operation: CloseOperation): PendingState {
  if (operation.status === 'cleanup-pending') {
    return cleanupStateOf(operation.cleanup);
  }

  if ('reason' in operation && operation.reason === 'archived-not-merged') {
    return operation.mergeState === 'done' ? 'worktree-left' : 'not-merged';
  }

  switch (operation.mergeState) {
    case 'done':
      return 'worktree-left';
    case 'pending':
      return 'not-merged';
    case undefined:
      return 'interrupted';
  }
}

function cleanupStateOf(cleanup: CloseCleanup | undefined): PendingState {
  if (cleanup?.reason === 'worktree-changed' || cleanup?.files?.keepOnly !== undefined) {
    return 'worktree-stays';
  }

  return cleanup?.reason === 'files-in-use' ? 'worktree-in-use' : 'worktree-left';
}
