import type { CommitChangedFile } from '@nevo/specflow-contracts/documents';

/** Git's context lines around a change (`-U3`), above and below one hunk. */
const CONTEXT_ROWS = 6;

export interface SkeletonMetrics {
  /** One code line, in px. */
  readonly lineHeight: number;
  /** How many code lines one viewport of the list holds. */
  readonly viewportLines: number;
}

type Counted = Pick<CommitChangedFile, 'status' | 'additions' | 'deletions'>;

/** Code rows (no header): changed lines (paired side by side in split) and one hunk's context. */
function codeRows(file: Counted, mode: 'unified' | 'split'): number {
  const changed =
    mode === 'split' ? Math.max(file.additions, file.deletions) : file.additions + file.deletions;

  return changed + (file.status === 'A' || file.status === 'D' ? 0 : CONTEXT_ROWS);
}

/**
 * The rows a file's diff is expected to have, from the manifest alone: its changed lines (paired
 * side by side in split), one hunk's context unless the whole file was added or deleted, and one
 * hunk header. Not capped: the height a diff far from the viewport is laid out at before it was
 * ever rendered (`DiffPane`'s `estimatedHeight`).
 */
export function expectedDiffRows(file: Counted, mode: 'unified' | 'split'): number {
  return codeRows(file, mode) + 1;
}

/** {@link expectedDiffRows} in px at the code line height. */
export function expectedDiffHeight(
  file: Counted,
  mode: 'unified' | 'split',
  lineHeight: number,
): number {
  return expectedDiffRows(file, mode) * lineHeight;
}

/**
 * The skeleton's rows while the patch is read: the expected rows, at most one viewport of lines
 * plus the header.
 */
export function estimatedDiffRows(
  file: Counted,
  mode: 'unified' | 'split',
  viewportLines: number,
): number {
  return Math.min(codeRows(file, mode), Math.max(1, viewportLines)) + 1;
}

/** The skeleton's height in px: the estimated rows at the code line height. */
export function estimatedDiffHeight(
  file: Counted,
  mode: 'unified' | 'split',
  metrics: SkeletonMetrics,
): number {
  return estimatedDiffRows(file, mode, metrics.viewportLines) * metrics.lineHeight;
}

/**
 * The fill of the viewer's skeleton bars (file headers and diff lines): the DS skeleton's own fill
 * (the selected-row surface) nearly disappears on the header band and on the diff's field, so the
 * bars take the strong border colour, which reads on both in either theme.
 */
export const SKELETON_BAR = 'bg-border-strong';
