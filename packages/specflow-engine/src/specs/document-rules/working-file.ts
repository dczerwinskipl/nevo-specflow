import { createHash } from 'node:crypto';
import { lstat, open, readlink } from 'node:fs/promises';
import { join } from 'node:path';

import { sha256Hex } from '../../hash';
import { isAbsent } from './errno';
import { READ_OPEN_FLAGS, readAt } from './verified-file';

const CHUNK_BYTES = 256 * 1024;

/**
 * What a working-tree path holds, for a caller that only needs its identity: the content hash and
 * size of a regular file, or why there is none. Never reads through a symbolic link (Git would commit
 * the link, not its target) and never reads more than `maxBytes`.
 */
export type WorkingFileHash =
  | { readonly kind: 'file'; readonly sha256: string; readonly bytes: number }
  | { readonly kind: 'absent' }
  /** A directory, a symbolic link, a special file or a file that cannot be opened. */
  | { readonly kind: 'not-regular' }
  | { readonly kind: 'too-large' };

/**
 * Hashes the regular file at `absolutePath` in chunks through one open descriptor. The size is
 * checked on the descriptor before anything is read and again while reading, so a file over
 * `maxBytes` (or one that grows) is refused without being held in memory.
 */
export async function hashWorkingFile(
  absolutePath: string,
  maxBytes: number,
): Promise<WorkingFileHash> {
  try {
    if (!(await lstat(absolutePath)).isFile()) {
      return { kind: 'not-regular' };
    }

    const handle = await open(absolutePath, READ_OPEN_FLAGS);
    try {
      const stat = await handle.stat();
      if (!stat.isFile()) {
        return { kind: 'not-regular' };
      }

      if (stat.size > maxBytes) {
        return { kind: 'too-large' };
      }

      const hash = createHash('sha256');
      let position = 0;
      for (;;) {
        const chunk = await readAt(handle, position, CHUNK_BYTES);
        if (chunk.length === 0) {
          break;
        }

        position += chunk.length;
        if (position > maxBytes) {
          return { kind: 'too-large' };
        }

        hash.update(chunk);
      }

      return { kind: 'file', sha256: hash.digest('hex'), bytes: position };
    } finally {
      await handle.close().catch(() => undefined);
    }
  } catch (error) {
    if (isAbsent(error)) {
      return { kind: 'absent' };
    }

    return { kind: 'not-regular' };
  }
}

export type WorkingFileContents =
  | { readonly kind: 'file'; readonly bytes: Buffer; readonly executable: boolean }
  | { readonly kind: 'absent' }
  | { readonly kind: 'not-regular' }
  | { readonly kind: 'too-large' };

/**
 * The bytes of the regular file at `absolutePath` and whether its owner may execute it, read
 * through one open descriptor. A file that cannot be opened throws.
 */
export async function readWorkingFile(
  absolutePath: string,
  maxBytes: number,
): Promise<WorkingFileContents> {
  try {
    if (!(await lstat(absolutePath)).isFile()) {
      return { kind: 'not-regular' };
    }

    const handle = await open(absolutePath, READ_OPEN_FLAGS);
    try {
      const stat = await handle.stat();
      if (!stat.isFile()) {
        return { kind: 'not-regular' };
      }

      if (stat.size > maxBytes) {
        return { kind: 'too-large' };
      }

      return {
        kind: 'file',
        bytes: await handle.readFile(),
        executable: (stat.mode & 0o100) !== 0,
      };
    } finally {
      await handle.close().catch(() => undefined);
    }
  } catch (error) {
    if (isAbsent(error)) {
      return { kind: 'absent' };
    }

    throw error;
  }
}

/**
 * Whether a folder on the way from `root` to `path` (relative, with `/`) is a symbolic link or a
 * Windows junction: what the path then holds is not the checkout's. `known` keeps the answers of one
 * read, one for each folder.
 */
export function isUnderLinkedFolder(
  root: string,
  path: string,
  known = new Map<string, Promise<boolean>>(),
): Promise<boolean> {
  // From the second last character: a folder is named with `/` at its end.
  const folder = path.slice(0, Math.max(0, path.lastIndexOf('/', path.length - 2)));
  if (folder === '') {
    return Promise.resolve(false);
  }

  let answer = known.get(folder);
  if (answer === undefined) {
    answer = isUnderLinkedFolder(root, folder, known).then(
      async (isUnder) => isUnder || (await isLink(join(root, folder))),
    );
    known.set(folder, answer);
  }

  return answer;
}

async function isLink(absolutePath: string): Promise<boolean> {
  try {
    return (await lstat(absolutePath)).isSymbolicLink();
  } catch (error) {
    if (isAbsent(error)) {
      return false;
    }

    throw error;
  }
}

/**
 * The symbolic link at `absolutePath`: its own target, and the hash that tells it from a file with the
 * same text. What it points to is never opened. `undefined`: no symbolic link is there.
 */
export async function readSymbolicLink(
  absolutePath: string,
): Promise<{ readonly target: string; readonly sha256: string } | undefined> {
  try {
    if (!(await lstat(absolutePath)).isSymbolicLink()) {
      return undefined;
    }

    const target = await readlink(absolutePath);

    return { target, sha256: sha256Hex(`symlink:${target}`) };
  } catch (error) {
    if (isAbsent(error)) {
      return undefined;
    }

    throw error;
  }
}
