import { lstat, open } from 'node:fs/promises';
import { isAbsolute, join, resolve } from 'node:path';

const SMALL_FILE_MAX_BYTES = 4096;

export async function readSmall(path: string): Promise<string | undefined> {
  const handle = await open(path, 'r');
  try {
    const stat = await handle.stat();
    if (!stat.isFile() || stat.size > SMALL_FILE_MAX_BYTES) {
      return undefined;
    }

    const buffer = Buffer.alloc(stat.size);
    const { bytesRead } = await handle.read(buffer, 0, stat.size, 0);

    return buffer.toString('utf8', 0, bytesRead);
  } finally {
    await handle.close();
  }
}

/** The Git directory of the checkout itself (a linked worktree has its own); `undefined`: none. */
export async function gitDirectoryOf(root: string): Promise<string | undefined> {
  const dotGit = join(root, '.git');
  const stat = await lstat(dotGit);
  if (stat.isDirectory()) {
    return dotGit;
  }

  if (!stat.isFile()) {
    return undefined;
  }

  const text = await readSmall(dotGit);
  const target = text === undefined ? undefined : /^gitdir:\s*(.+?)\s*$/mu.exec(text)?.[1];

  return target === undefined ? undefined : isAbsolute(target) ? target : resolve(root, target);
}

/**
 * The directory the checkout shares with its siblings (`git rev-parse --git-common-dir`): the
 * administrative directory itself, or what its `commondir` file names in a linked worktree. Per-worktree
 * state (HEAD, index, merge and rebase state) lives in the worktree's own directory; `info/exclude` and
 * `config` live here.
 */
export async function commonDirectoryOf(gitDirectory: string): Promise<string> {
  const text = await readSmall(join(gitDirectory, 'commondir')).catch(() => undefined);
  const target = text?.trim();
  if (target === undefined || target === '') {
    return gitDirectory;
  }

  return isAbsolute(target) ? target : resolve(gitDirectory, target);
}
