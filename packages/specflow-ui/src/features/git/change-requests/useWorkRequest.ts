import type { BranchChangeRequest } from '@nevo/specflow-contracts/specs';
import { useChangeRequests } from '../read-model';

export type WorkRequest = Required<BranchChangeRequest>;

/**
 * What a closing made of the pull request of the work that was still open: closed, or why it is not.
 * Of one that somebody merged, reopened or closed since, that is not true any more, so nothing.
 */
export function useWorkRequest(
  specId: string,
  branch: BranchChangeRequest | undefined,
): WorkRequest | undefined {
  const outcome = branch?.outcome;
  const { data } = useChangeRequests(specId, { enabled: outcome !== undefined });
  if (!branch || outcome === undefined) {
    return undefined;
  }

  const { number, url } = branch;
  const state =
    data?.status === 'available'
      ? data.changeRequests.find((one) => one.number === number)?.state
      : undefined;
  const isStill = state === undefined || state === (outcome === 'closed' ? 'closed' : 'open');

  return isStill ? { number, url, outcome } : undefined;
}
