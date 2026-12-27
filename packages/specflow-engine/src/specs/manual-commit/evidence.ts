import type { CommitPort } from '../../version-control/commits/port';
import type { SnapshotEntry } from './payload';
import { readWorkingContents } from './working';

/**
 * Whether HEAD already holds the manual commit, however it got there (a hand commit, an amended one):
 * no path of the snapshot differs from HEAD, and each is exactly its recorded post-image.
 */
export async function headHoldsSnapshot(
  commits: CommitPort,
  root: string,
  entries: readonly SnapshotEntry[],
): Promise<boolean> {
  const paths = entries.map((entry) => entry.path);
  const split = await commits.effectivePaths(root, paths);
  if (split.effective.length > 0) {
    return false;
  }

  const working = await readWorkingContents(root, paths);

  return entries.every((entry) => working.get(entry.path) === entry.postSha256);
}
