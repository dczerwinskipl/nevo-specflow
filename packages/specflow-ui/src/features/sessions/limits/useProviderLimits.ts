import { useQuery } from '@tanstack/react-query';
import type { ProviderLimits } from '@nevo/specflow-contracts/sessions';
import { isApiError } from '../../../api';
import type { LimitsReading } from './limitWindows';

/**
 * Where an agent picker reads its providers' account limits for one start
 * (`GET /api/session-providers/limits`): the read and its query key, the start's query (`{specId}`
 * or `{}`), so pickers of the same start share one cache entry. Whoever owns the start's provider
 * catalogue builds it for the same start; a picker without one (the demo) shows no limits.
 */
export interface ProviderLimitsSource {
  readonly queryKey: readonly unknown[];
  readonly read: (signal?: AbortSignal) => Promise<ProviderLimits>;
}

/**
 * How often an open picker reads the limits again. The Runtime counts a read as an open picker for
 * 2 minutes (it then keeps those accounts' readings current), so a picker reads at least every
 * minute while it is shown; the read stops when the picker unmounts.
 */
export const providerLimitsRefetchMs = 60_000;

/**
 * The providers' limit readings by provider id while the picker is mounted. A pending read leaves
 * the tiles without limits: they are information, never a reason to block a choice. When a later
 * read fails the last answer stays, and its readings turn stale by their own `staleAt`
 * (`selectLimitWindows`); when it is refused (no longer signed in or allowed), nothing read before
 * is shown again.
 */
export function useProviderLimits(
  source: ProviderLimitsSource | undefined,
): ReadonlyMap<string, LimitsReading> | undefined {
  const query = useQuery({
    queryKey: ['session-provider-limits', ...(source?.queryKey ?? [])],
    queryFn: ({ signal }) => source!.read(signal),
    enabled: source !== undefined,
    staleTime: 0,
    retry: false,
    refetchInterval: providerLimitsRefetchMs,
    select: (data) => new Map(data.items.map((item) => [item.providerId, item.limits] as const)),
  });

  const denied =
    isApiError(query.error) &&
    (query.error.kind === 'forbidden' || query.error.kind === 'unauthenticated');

  return source && !denied ? query.data : undefined;
}
