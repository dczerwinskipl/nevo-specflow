import { useState } from 'react';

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
  readonly isError: boolean;
  readonly hasData: boolean;
  readonly dataUpdatedAt: number;
  /** Every failed read of the query so far (TanStack `errorUpdateCount`). */
  readonly errorUpdateCount: number;
}

/**
 * {@link refreshFailedOf} over a live query: counts the reads that failed since the last good one
 * (the query's failure count when it last read data is the baseline; a read failing when the page
 * mounts counts as one).
 */
export function useRefreshFailed(read: ReadFacts, ownFailedAt?: number): boolean {
  const [base, setBase] = useState(() => ({
    at: read.dataUpdatedAt,
    errors: read.errorUpdateCount - (read.isError ? 1 : 0),
  }));
  let current = base;
  if (base.at !== read.dataUpdatedAt) {
    // A good read landed: the failures count from here.
    current = { at: read.dataUpdatedAt, errors: read.errorUpdateCount };
    setBase(current);
  }

  return refreshFailedOf({
    isError: read.isError,
    hasData: read.hasData,
    dataUpdatedAt: read.dataUpdatedAt,
    consecutiveFailures: read.isError ? read.errorUpdateCount - current.errors : 0,
    ownFailedAt,
  });
}
