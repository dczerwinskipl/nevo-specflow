import { lstatSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';

import { ProjectHomeError } from '../project/home/error';

/** By checkout root, the first `.git` this process ran Git with: `file`, or the folder's identity. */
const pinned = new Map<string, string>();

function entryOf(root: string): string | undefined {
  try {
    const entry = lstatSync(join(root, '.git'), { bigint: true });

    return entry.isDirectory()
      ? // A file system without stable numbers has nothing to compare.
        entry.ino === 0n
        ? 'folder'
        : `folder:${String(entry.dev)}:${String(entry.ino)}`
      : 'file';
  } catch {
    return undefined;
  }
}

/**
 * Refuses a checkout whose `.git` folder is another one than when this process first ran Git there, as
 * any repository that is no longer the project's: it brings its own configuration. No Git command
 * replaces the folder of a repository. The `.git` file of a linked worktree may have another text (a
 * worktree made again at the same path) but not become a folder; that it leads to this project's
 * repository is verified with the checkout. A missing `.git` is Git's to report. Restarting SpecFlow
 * accepts the new one.
 */
export function assertSameRepository(cwd: string): void {
  for (let root = resolve(cwd); ; root = dirname(root)) {
    const now = entryOf(root);
    if (now !== undefined) {
      const before = pinned.get(root);
      if (before !== undefined && now !== before) {
        throw new ProjectHomeError(
          'PROJECT_HOME_MISMATCH',
          'The .git of this checkout was replaced while SpecFlow was running, so SpecFlow runs no Git there. Check it, then restart SpecFlow.',
        );
      }

      pinned.set(root, now);

      return;
    }

    if (dirname(root) === root) {
      return;
    }
  }
}
