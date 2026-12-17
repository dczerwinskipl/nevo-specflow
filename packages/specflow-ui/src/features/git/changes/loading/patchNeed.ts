import {
  COMMIT_PATCH_LARGE_LINES,
  type CommitChangedFile,
} from '@nevo/specflow-contracts/documents';

/**
 * What a file's card needs from the patches read:
 * - `none`: the card shows one line from the manifest alone (binary, symbolic link, submodule,
 *   a rename or a mode change without content changes); it is never requested;
 * - `batch`: its patch is read with other files, in batches;
 * - `load-diff`: a large file; nothing is read until the owner presses Load diff;
 * - `full`: Load diff was pressed; it is read alone, past the size threshold.
 */
export type PatchNeed = 'none' | 'batch' | 'load-diff' | 'full';

/** A file whose manifest line counts are over the large threshold. */
export function isLargeFile(file: CommitChangedFile): boolean {
  return file.additions + file.deletions > COMMIT_PATCH_LARGE_LINES;
}

/**
 * `loaded`: the owner pressed Load diff for this file (a large file, or one whose batched read
 * answered `too-large`).
 */
export function patchNeed(file: CommitChangedFile, loaded: boolean): PatchNeed {
  if (file.binary || file.object !== 'file' || file.additions + file.deletions === 0) {
    return 'none';
  }

  if (loaded) {
    return 'full';
  }

  return isLargeFile(file) ? 'load-diff' : 'batch';
}
