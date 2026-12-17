import type { CommitChangedFile } from '@nevo/specflow-contracts/documents';

/** Git's context lines around a change (`-U3`), above and below one hunk. */
const CONTEXT_ROWS = 6;

export interface SkeletonMetrics {
  /** One code line, in px. */
  readonly lineHeight: number;
  /** How many code lines one viewport of the list holds. */
  readonly viewportLines: number;
}

/**
 * The rows a file's diff is expected to have before its patch arrives, from the manifest alone:
 * its changed lines (paired side by side in split), one hunk's context unless the whole file was
 * added or deleted, and one hunk header. At most one viewport of lines, plus the header.
 */
export function estimatedDiffRows(
  file: Pick<CommitChangedFile, 'status' | 'additions' | 'deletions'>,
  mode: 'unified' | 'split',
  viewportLines: number,
): number {
  const changed =
    mode === 'split' ? Math.max(file.additions, file.deletions) : file.additions + file.deletions;
  const context = file.status === 'A' || file.status === 'D' ? 0 : CONTEXT_ROWS;

  return Math.min(changed + context, Math.max(1, viewportLines)) + 1;
}

/** The skeleton's height in px: the estimated rows at the code line height. */
export function estimatedDiffHeight(
  file: Pick<CommitChangedFile, 'status' | 'additions' | 'deletions'>,
  mode: 'unified' | 'split',
  metrics: SkeletonMetrics,
): number {
  return estimatedDiffRows(file, mode, metrics.viewportLines) * metrics.lineHeight;
}
