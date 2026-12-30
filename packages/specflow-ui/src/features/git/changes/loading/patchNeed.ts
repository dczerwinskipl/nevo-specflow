import { COMMIT_PATCH_LARGE_LINES } from '@nevo/specflow-contracts/documents';
import type { ChangedFile } from '../api';

/**
 * What a file's card needs from the patches read:
 * - `none`: the card shows one line from the manifest alone (a hidden or unread file, binary, a symbolic
 *   link's or a submodule's own change, a rename or a mode change without content changes); it is
 *   never requested;
 * - `batch`: its patch is read with other files, in batches;
 * - `load-diff`: a large file; nothing is read until the owner presses Load diff;
 * - `full`: Load diff was pressed; it is read alone, past the size threshold.
 */
export type PatchNeed = 'none' | 'batch' | 'load-diff' | 'full';

/** A file whose manifest line counts are over the large threshold. */
export function isLargeFile(file: ChangedFile): boolean {
  return !file.uncounted && file.additions + file.deletions > COMMIT_PATCH_LARGE_LINES;
}

/** What a Git mode holds: a symbolic link (`120000`), a submodule (`160000`) or a file. */
function objectOfMode(mode: string): ChangedFile['object'] {
  return mode === '120000' ? 'symlink' : mode === '160000' ? 'submodule' : 'file';
}

/**
 * The path holds another kind of object than before (`T`: a file became a symbolic link or a
 * submodule, or back). Its patch is Git's deletion of the old object and creation of the new one,
 * so the removed lines are read like any text change; the manifest's `object` names only the new
 * side.
 */
export function isTypeChange(file: ChangedFile): boolean {
  return (
    file.status === 'T' ||
    (file.oldMode !== undefined &&
      file.newMode !== undefined &&
      objectOfMode(file.oldMode) !== objectOfMode(file.newMode))
  );
}

/**
 * `loaded`: the owner pressed Load diff for this file (a large file, or one whose batched read
 * answered `too-large`). A file without counts is read to know what it holds. A symbolic link's target change and a submodule's commit change are one
 * line from the manifest; a type change is read as a patch.
 */
export function patchNeed(file: ChangedFile, loaded: boolean): PatchNeed {
  if (
    file.hidden ||
    file.unread ||
    file.binary ||
    (file.object !== 'file' && !isTypeChange(file)) ||
    (!file.uncounted && file.additions + file.deletions === 0)
  ) {
    return 'none';
  }

  if (loaded) {
    return 'full';
  }

  return isLargeFile(file) ? 'load-diff' : 'batch';
}
