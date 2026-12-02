/**
 * How long reads must keep failing after the last good one before the Overview says its data may be
 * stale: longer than one background re-read (every 10 s), so one failed tick (a blip, a 429) is not
 * shown, and two in a row are.
 */
export const STALE_AFTER_MS = 15_000;

/**
 * Whether the Overview says it could not refresh: the owner's own Refresh failed and nothing was read
 * since, or background reads have kept failing for {@link STALE_AFTER_MS} since the last good one.
 * Pure.
 */
export function refreshFailedOf(read: {
  readonly isError: boolean;
  readonly hasData: boolean;
  readonly dataUpdatedAt: number;
  readonly errorUpdatedAt: number;
  /** When the owner's own Refresh failed, if it did. */
  readonly ownFailedAt: number | undefined;
}): boolean {
  if (!read.isError || !read.hasData) {
    return false;
  }

  return (
    (read.ownFailedAt !== undefined && read.ownFailedAt >= read.dataUpdatedAt) ||
    read.errorUpdatedAt - read.dataUpdatedAt >= STALE_AFTER_MS
  );
}
