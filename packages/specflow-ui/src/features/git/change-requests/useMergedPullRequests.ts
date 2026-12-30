import type { ChangeRequest, HostingProvider } from '@nevo/specflow-contracts/specs';
import { useChangeRequests } from '../read-model';

/**
 * The pull requests that brought the work of a Specification, the first one first; the one with its
 * archive has a branch of its own. `undefined` without one, and when they cannot be read.
 */
export function useMergedPullRequests(
  specId: string,
  options: { readonly enabled: boolean },
): { readonly provider: HostingProvider; readonly merged: readonly ChangeRequest[] } | undefined {
  const { data } = useChangeRequests(specId, options);
  if (!options.enabled || data?.status !== 'available' || data.failure) {
    return undefined;
  }

  const merged = data.changeRequests.filter(({ state }) => state === 'merged').reverse();

  return merged.length > 0 ? { provider: data.provider, merged } : undefined;
}
