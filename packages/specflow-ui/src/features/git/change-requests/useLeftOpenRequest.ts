import type { BranchChangeRequest } from '@nevo/specflow-contracts/specs';
import { useChangeRequests } from '../read-model';

export interface LeftOpenRequest extends Pick<BranchChangeRequest, 'number' | 'url'> {
  readonly outcome: Exclude<NonNullable<BranchChangeRequest['outcome']>, 'closed'>;
}

/**
 * The pull request of the work that a closing could not close: it says how the closing left it, so one
 * that the host has as ended since is not told of.
 */
export function useLeftOpenRequest(
  specId: string,
  branch: BranchChangeRequest | undefined,
): LeftOpenRequest | undefined {
  const outcome = branch?.outcome === 'closed' ? undefined : branch?.outcome;
  const { data } = useChangeRequests(specId, { enabled: outcome !== undefined });
  if (!branch || outcome === undefined) {
    return undefined;
  }

  const { number, url } = branch;
  const known =
    data?.status === 'available'
      ? data.changeRequests.find((one) => one.number === number)
      : undefined;

  return known && known.state !== 'open' ? undefined : { number, url, outcome };
}
