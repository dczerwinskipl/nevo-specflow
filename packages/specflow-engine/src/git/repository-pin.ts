import { existsSync, lstatSync, readFileSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';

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
 * Whether a repository starts at `root`; refuses it when it is another one than before. A checkout
 * whose folder is gone too was removed: no Git starts there, and one made again later at the same path
 * is compared with it.
 */
function checked(root: string): string | undefined {
  const now = entryOf(root);
  const before = pinned.get(root);
  if (before !== undefined && now !== before && (now !== undefined || existsSync(root))) {
    throw new ProjectHomeError(
      'PROJECT_HOME_MISMATCH',
      'The .git of this checkout was replaced while SpecFlow was running, so SpecFlow runs no Git there. Check it, then restart SpecFlow.',
    );
  }

  if (now !== undefined) {
    pinned.set(root, now);
  }

  return now;
}

/** The checkout whose `.git` folder a linked worktree shares, when its `.git` file leads to one. */
function mainCheckoutOf(worktree: string): string | undefined {
  try {
    const link = /^gitdir: (.+)$/m.exec(readFileSync(join(worktree, '.git'), 'utf8'))?.[1];
    if (link === undefined) {
      return undefined;
    }

    const gitDirectory = resolve(worktree, link.trim());
    const shared = resolve(
      gitDirectory,
      readFileSync(join(gitDirectory, 'commondir'), 'utf8').trim(),
    );

    return basename(shared) === '.git' ? dirname(shared) : undefined;
  } catch {
    // Not a linked worktree (a submodule), or one Git cannot use either.
    return undefined;
  }
}

/**
 * Refuses a checkout whose `.git` folder is another one than when this process first ran Git there, as
 * any repository that is no longer the project's: it brings its own configuration. No Git command
 * replaces the folder of a repository. The `.git` file of a linked worktree may have another text (a
 * worktree made again at the same path) but not become a folder; that it leads to this project's
 * repository is verified with the checkout, and the folder it shares is compared here. A checkout that
 * had a `.git` and has none now is refused too: Git would look for a repository in and above it.
 * After a restart this check starts anew; Project Home still verifies its own marker in `.git`.
 */
export function assertSameRepository(cwd: string): void {
  for (let root = resolve(cwd); ; root = dirname(root)) {
    const entry = checked(root);
    if (entry !== undefined) {
      const main = entry === 'file' ? mainCheckoutOf(root) : undefined;
      if (main !== undefined) {
        checked(main);
      }

      return;
    }

    if (dirname(root) === root) {
      return;
    }
  }
}
