import type { BranchUpdateStatusView } from '@nevo/specflow-contracts/specs';
import type { CheckoutGitState } from '@nevo/specflow-contracts/documents';

/**
 * The checkout's current branch from live Git reads only: the branch update preview (read now)
 * and the checkout's Git state. Never an open update's `operation.branch`: that is the branch
 * pinned when the update started, not where the checkout is now. `undefined` when neither says.
 */
export function liveCurrentBranch(
  status: BranchUpdateStatusView | undefined,
  git: Extract<CheckoutGitState, { git: 'on' }> | undefined,
): string | undefined {
  return (status?.kind === 'preview' ? status.preview.branch : undefined) ?? git?.branch;
}
