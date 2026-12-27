import { ASKED_FILES_MAX, LOCAL_FOLDER, type WorktreeContents } from './classify';
import { measureAll } from './files';
import type { WorktreeFiles } from './model';

const ENTRIES_MAX = ASKED_FILES_MAX;

export function closedFolder(folder: string): string {
  return LOCAL_FOLDER + 'closed/' + folder;
}

/** `contents` of the worktree in `root` with the folder its copies go to. */
export async function describeWorktreeFiles(
  root: string,
  contents: WorktreeContents,
  folder: string,
): Promise<WorktreeFiles> {
  return {
    remove: { entries: contents.remove.slice(0, ENTRIES_MAX), count: contents.remove.length },
    copy: {
      entries: await measureAll(
        root,
        contents.copy.slice(0, ENTRIES_MAX).map((path) => ({ path })),
      ),
      count: contents.copy.length,
      destination: closedFolder(folder),
    },
    ask: {
      entries: contents.ask.slice(0, ENTRIES_MAX),
      count: contents.ask.length,
      seen: contents.seen,
    },
    ...(contents.keepOnly ? { keepOnly: contents.keepOnly } : {}),
  };
}
