import {
  hashKey,
  useQueryClient,
  type Query,
  type QueryCache,
  type QueryKey,
} from '@tanstack/react-query';
import { useCallback, useSyncExternalStore } from 'react';

/**
 * How many reads in a row must fail after the last good one before a page says its data may be
 * stale: one failed read (a blip, a 429, the first read after a hidden tab returns) changes nothing,
 * two in a row do.
 */
export const STALE_AFTER_FAILURES = 2;

/**
 * Whether a page says it could not refresh: the owner's own Refresh failed and nothing was read
 * since, or {@link STALE_AFTER_FAILURES} reads in a row failed since the last good one. Pure.
 */
export function refreshFailedOf(read: {
  readonly isError: boolean;
  readonly hasData: boolean;
  readonly dataUpdatedAt: number;
  /** Reads that failed in a row since the last good one. */
  readonly consecutiveFailures: number;
  /** When the owner's own Refresh failed, if it did. */
  readonly ownFailedAt: number | undefined;
}): boolean {
  if (!read.isError || !read.hasData) {
    return false;
  }

  return (
    (read.ownFailedAt !== undefined && read.ownFailedAt >= read.dataUpdatedAt) ||
    read.consecutiveFailures >= STALE_AFTER_FAILURES
  );
}

/** The facts of a query read the stale rule needs (TanStack's own result fields). */
export interface ReadFacts {
  /** The query the facts come from: its failures count from its own last good read. */
  readonly queryKey: QueryKey;
  readonly isError: boolean;
  readonly hasData: boolean;
  readonly dataUpdatedAt: number;
  /** Every failed read of the query so far (TanStack `errorUpdateCount`). */
  readonly errorUpdateCount: number;
}

/**
 * The query's failure count when it last read data, per query instance. It is recorded when the
 * query cache reports the good read, not when React renders it: a good read and the next failure
 * can reach React in one render, and that failure must still count.
 */
const failuresAtLastGoodRead = new WeakMap<object, number>();

function baselineOf(query: Query): number {
  let baseline = failuresAtLastGoodRead.get(query);
  if (baseline === undefined) {
    // First seen here: a read failing right now counts as one.
    baseline = query.state.errorUpdateCount - (query.state.status === 'error' ? 1 : 0);
    failuresAtLastGoodRead.set(query, baseline);
  }

  return baseline;
}

/** The query caches whose good reads are recorded: one listener per cache, for its lifetime. */
const recordingCaches = new WeakSet<QueryCache>();

/**
 * Records every query's good reads in `cache` from now on, whether or not a page that reads it is
 * mounted: a good read while the page is away must still reset the count when it comes back.
 */
function recordGoodReads(cache: QueryCache): void {
  if (recordingCaches.has(cache)) {
    return;
  }

  recordingCaches.add(cache);
  cache.subscribe((event) => {
    if (event.type === 'updated' && event.action.type === 'success') {
      failuresAtLastGoodRead.set(event.query, event.query.state.errorUpdateCount);
    }
  });
}

function subscribeToGoodReads(cache: QueryCache, queryHash: string, onChange: () => void) {
  return cache.subscribe((event) => {
    if (
      event.type === 'updated' &&
      event.action.type === 'success' &&
      event.query.queryHash === queryHash
    ) {
      onChange();
    }
  });
}

/**
 * {@link refreshFailedOf} over a live query: counts the reads that failed since the query's last
 * good one (a read failing when the page first sees the query counts as one).
 */
export function useRefreshFailed(read: ReadFacts, ownFailedAt?: number): boolean {
  const cache = useQueryClient().getQueryCache();
  recordGoodReads(cache);
  const queryHash = hashKey(read.queryKey);
  const subscribe = useCallback(
    (onChange: () => void) => subscribeToGoodReads(cache, queryHash, onChange),
    [cache, queryHash],
  );
  const snapshot = () => {
    const query = cache.get(queryHash);

    return query ? baselineOf(query) : 0;
  };

  const baseline = useSyncExternalStore(subscribe, snapshot, snapshot);

  return refreshFailedOf({
    isError: read.isError,
    hasData: read.hasData,
    dataUpdatedAt: read.dataUpdatedAt,
    consecutiveFailures: read.isError ? Math.max(0, read.errorUpdateCount - baseline) : 0,
    ownFailedAt,
  });
}
