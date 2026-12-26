import { join } from 'node:path';

import { ASKED_FILES_MAX, LOCAL_FOLDER, type WorktreeContents } from './classify';
import { measure } from './files';
import type { FolderSize, MeasuredSize, WorktreeFiles } from './model';

const ENTRIES_MAX = ASKED_FILES_MAX;
/** Counting stops here, for the copied and the asked files each. */
const MEASURED: FolderSize = { files: 10_000, bytes: Number.MAX_SAFE_INTEGER };

export function closedFolder(folder: string): string {
  return LOCAL_FOLDER + 'closed/' + folder;
}

/** `contents` of the worktree in `root` with sizes and the folder its copies go to. */
export async function describeWorktreeFiles(
  root: string,
  contents: WorktreeContents,
  folder: string,
): Promise<WorktreeFiles> {
  const sized = async <T extends { readonly path: string }>(entries: readonly T[]) => {
    const budget = { ...MEASURED };
    const measured: (T & MeasuredSize)[] = [];
    for (const entry of entries.slice(0, ENTRIES_MAX)) {
      measured.push({ ...entry, ...(await measure(join(root, entry.path), budget)) });
    }

    return measured;
  };

  return {
    remove: { entries: contents.remove.slice(0, ENTRIES_MAX), count: contents.remove.length },
    copy: {
      entries: await sized(contents.copy.map((path) => ({ path }))),
      count: contents.copy.length,
      destination: closedFolder(folder),
    },
    ask: {
      entries: await sized(contents.ask),
      count: contents.ask.length,
      seen: contents.seen,
    },
    ...(contents.keepOnly ? { keepOnly: contents.keepOnly } : {}),
  };
}
