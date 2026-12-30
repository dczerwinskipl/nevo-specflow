import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

/** What a tree or an index holds at a path. */
export interface TreeEntry {
  readonly mode: string;
  readonly id: string;
}

/**
 * Runs `work` with the environment that gives Git an empty index of its own, so a tree can be made
 * without the index of a checkout.
 */
export async function withTemporaryIndex<T>(
  work: (env: { readonly GIT_INDEX_FILE: string }) => Promise<T>,
): Promise<T> {
  const directory = await mkdtemp(join(tmpdir(), 'nevo-index-'));
  try {
    return await work({ GIT_INDEX_FILE: join(directory, 'index') });
  } finally {
    await rm(directory, { recursive: true, force: true }).catch(() => undefined);
  }
}

/**
 * Input of `update-index -z --index-info`: `undefined` removes a path. Removals first, so a folder can
 * take the place of a file. `idLength`: of the object ids of the repository.
 */
export function indexInfo(
  entries: ReadonlyMap<string, TreeEntry | undefined>,
  idLength: number,
): string {
  const gone = '0 ' + '0'.repeat(idLength);
  const lines = [...entries].sort(
    ([, a], [, b]) => Number(a !== undefined) - Number(b !== undefined),
  );

  return lines
    .map(([path, entry]) => (entry ? `${entry.mode} ${entry.id}` : gone) + `\t${path}\0`)
    .join('');
}
