import { join, posix } from 'node:path';

import { ASKED_FILES_MAX, LOCAL_FOLDER, type WorktreeContents } from './classify';
import { countFiles, measureAll } from './files';
import { COPY_LIMIT } from './inspect';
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
  const mostFilesIn =
    contents.keepOnly === 'too-many-files' ? await fullestFolder(root, contents) : undefined;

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
    ...(mostFilesIn !== undefined ? { mostFilesIn } : {}),
  };
}

/** The folder with the most files of the list that is too long; none when no folder stands out. */
async function fullestFolder(
  root: string,
  { ask, copy }: WorktreeContents,
): Promise<string | undefined> {
  const counts = new Map<string, number>();
  if (ask.length > ASKED_FILES_MAX) {
    for (const { path } of ask) {
      const folder = posix.dirname(path);
      counts.set(folder, (counts.get(folder) ?? 0) + 1);
    }

    counts.delete('.');
  } else {
    for (const path of copy) {
      counts.set(path, await countFiles(join(root, path), COPY_LIMIT.files));
    }
  }

  const [folder, files] = [...counts].reduce<readonly [string | undefined, number]>(
    (most, one) => (one[1] > most[1] ? one : most),
    [undefined, 1],
  );

  return files > 1 ? folder : undefined;
}
