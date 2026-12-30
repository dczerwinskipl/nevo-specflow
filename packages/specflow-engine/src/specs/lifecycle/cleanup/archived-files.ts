import { lstat, readFile } from 'node:fs/promises';
import { join } from 'node:path';

import { sha256Hex } from '../../../hash';
import type { CloseArchiveRequest } from '../model';
import { isMissing } from './files';

/**
 * Those of the `changed` files of a worktree that the archive does not have. A Close through a change
 * request archives the files as they are on disk and commits nothing in the worktree, so there they
 * still count as changes. Only a file of the Specification that is byte for byte the archived one, or
 * that was gone already, is safe to remove.
 */
export async function notArchived(
  root: string,
  changed: readonly string[],
  slug: string,
  { activeFiles }: Pick<CloseArchiveRequest, 'activeFiles'>,
): Promise<readonly string[]> {
  const folder = `specs/active/${slug}/`;
  const archived = new Map(activeFiles.map(({ relativePath, sha256 }) => [relativePath, sha256]));
  const kept: string[] = [];
  for (const path of changed) {
    if (!path.startsWith(folder) || (await hashOf(join(root, path))) !== archived.get(path)) {
      kept.push(path);
    }
  }

  return kept;
}

/** `undefined`: there is nothing; `null`: it is no plain file. */
async function hashOf(path: string): Promise<string | null | undefined> {
  try {
    return (await lstat(path)).isFile() ? sha256Hex(await readFile(path)) : null;
  } catch (error) {
    if (isMissing(error)) {
      return undefined;
    }

    throw error;
  }
}
