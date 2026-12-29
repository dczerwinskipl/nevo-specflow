import { useQuery } from '@tanstack/react-query';
import type { ProviderLimitCheck, ProviderLimits } from '@nevo/specflow-contracts/sessions';
import { isApiError } from '../../../api';
import type { ManagedSessionsApi } from '../managed/api';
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
  /** The owner's check of a limit, and their permission to start in spite of it (`LimitCheck`). */
  readonly check?: (providerId: string, action: 'check' | 'allow') => Promise<ProviderLimitCheck>;
  /** Takes back the permission given at `allowedAt`; only a screen that shows it needs this. */
  readonly withdraw?: (providerId: string, allowedAt: string) => Promise<void>;
  /** What the owner of the source reads again after a check, beside the limits and catalogues. */
  readonly onChecked?: () => unknown;
}

/** A permission in force: when it was given, which names it, and until when it holds. */
export type LimitPermission = NonNullable<ProviderLimits['items'][number]['allowed']>;

/** The limits of a start in a Specification, or of a standalone one. */
export function providerLimitsSource(
  api: ManagedSessionsApi,
  specId?: string,
  onChecked?: () => unknown,
): ProviderLimitsSource {
  const query = specId === undefined ? {} : { specId };

  return {
    queryKey: [query],
    read: (signal) => api.providerLimits(query, signal),
    check: (providerId, action) => api.checkProviderLimit(providerId, action, query),
    withdraw: (providerId, allowedAt) =>
      api.withdrawProviderLimitPermission(providerId, allowedAt, query),
    ...(onChecked ? { onChecked } : {}),
  };
}

/**
 * How often an open picker reads the limits again. The Runtime counts a read as an open picker for
 * 2 minutes (it then keeps those accounts' readings current), so a picker reads at least every
 * minute while it is shown; the read stops when the picker unmounts.
 */
export const providerLimitsRefetchMs = 60_000;

/** Query lifecycle, separate from the freshness carried by each provider reading.
 * Ready with an empty map means a successful read returned no provider readings, never 0% usage.
 * Refused reads expose no retained values, including while another read is in flight.
 */
export type ProviderLimitsState =
  | {
      readonly status: 'no-source' | 'pending' | 'denied';
      readonly readings?: undefined;
    }
  | {
      readonly status: 'initial-error';
      readonly readings?: undefined;
      /** Reads again now, without waiting for the next interval. */
      readonly retry: () => void;
    }
  | {
      readonly status: 'ready' | 'refreshing' | 'refresh-error';
      readonly readings: ReadonlyMap<string, LimitsReading>;
      /** By provider, the owner's permission to start in spite of its used-up limit. */
      readonly allowed?: ReadonlyMap<string, LimitPermission>;
    };

const byProvider = ({ items }: ProviderLimits) => ({
  readings: new Map(items.map((item) => [item.providerId, item.limits] as const)),
  allowed: new Map(
    items.flatMap(({ providerId, allowed }) => (allowed ? [[providerId, allowed] as const] : [])),
  ),
});

/** The one query owner for both lifecycle-aware presentation and the legacy readings accessor. */
export function useProviderLimitsState(
  source: ProviderLimitsSource | undefined,
): ProviderLimitsState {
  const query = useQuery({
    queryKey: ['session-provider-limits', ...(source?.queryKey ?? [])],
    queryFn: ({ signal }) => source!.read(signal),
    enabled: source !== undefined,
    staleTime: 0,
    retry: false,
    refetchInterval: providerLimitsRefetchMs,
    select: byProvider,
  });

  if (!source) {
    return { status: 'no-source' };
  }

  const denied =
    isApiError(query.error) &&
    (query.error.kind === 'forbidden' || query.error.kind === 'unauthenticated');
  if (denied) {
    return { status: 'denied' };
  }

  if (query.data !== undefined) {
    return {
      status: query.isFetching ? 'refreshing' : query.isError ? 'refresh-error' : 'ready',
      ...query.data,
    };
  }

  return query.isError
    ? { status: 'initial-error', retry: () => void query.refetch() }
    : { status: 'pending' };
}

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
  return useProviderLimitsState(source).readings;
}
