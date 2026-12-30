import { join, posix } from 'node:path';

import {
  ASKED_FILES_MAX,
  LOCAL_FOLDER,
  removedIn,
  SCRATCH_FOLDER,
  type WorktreeContents,
} from './classify';
import { countFiles, measureAll } from './files';
import { COPY_LIMIT } from './inspect';
import type { RemovedPath, WorktreeFiles } from './model';

const ENTRIES_MAX = ASKED_FILES_MAX;
/** Above it, build output in the scratch folder is listed by the folder at its top. */
const SCRATCH_PATHS_MAX = 10;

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
  const removed = describeRemoved(contents.remove);

  return {
    remove: { entries: removed.slice(0, ENTRIES_MAX), count: removed.length },
    copy: {
      entries: await measureAll(
        root,
        contents.copy.slice(0, ENTRIES_MAX).map((path) => ({ path })),
        removedIn(contents),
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

function describeRemoved(remove: readonly string[]): readonly RemovedPath[] {
  const inScratch = remove.filter((path) => path.startsWith(SCRATCH_FOLDER));
  if (inScratch.length <= SCRATCH_PATHS_MAX) {
    return remove.map((path) => ({ path }));
  }

  const folders = new Map<string, string[]>();
  for (const path of inScratch) {
    const end = path.indexOf('/', SCRATCH_FOLDER.length);
    const folder = end < 0 ? path : path.slice(0, end + 1);
    const below = folders.get(folder);
    if (below) {
      below.push(path);
    } else {
      folders.set(folder, [path]);
    }
  }

  return [
    ...[...folders].map(([folder, [path, ...more]]) =>
      more.length > 0 ? { path: folder, buildOutput: more.length + 1 } : { path: path ?? folder },
    ),
    ...remove.filter((path) => !path.startsWith(SCRATCH_FOLDER)).map((path) => ({ path })),
  ];
}

/** The folder with the most files of the list that is too long; none when no folder stands out. */
async function fullestFolder(
  root: string,
  contents: WorktreeContents,
): Promise<string | undefined> {
  const { ask, copy } = contents;
  const leftOutOf = removedIn(contents);
  const counts = new Map<string, number>();
  if (ask.length > ASKED_FILES_MAX) {
    for (const { path } of ask) {
      const folder = posix.dirname(path);
      counts.set(folder, (counts.get(folder) ?? 0) + 1);
    }

    counts.delete('.');
  } else {
    for (const path of copy) {
      counts.set(path, await countFiles(join(root, path), COPY_LIMIT.files, leftOutOf(path)));
    }
  }

  const [folder, files] = [...counts].reduce<readonly [string | undefined, number]>(
    (most, one) => (one[1] > most[1] ? one : most),
    [undefined, 1],
  );

  return files > 1 ? folder : undefined;
}
