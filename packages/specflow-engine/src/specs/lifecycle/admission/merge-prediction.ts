import { KEEP_ADDED_FILES_IN_PLACE } from '../../../version-control/git/integration-scratch';
import { simulateMerge } from '../../../version-control/git/simulated-merge';
import { diffPaths, readBranchContents } from './branch-contents';

/**
 * The paths that would stop the merge of `source` into `target`, found without touching a ref or a
 * checkout: the merge conflicts, or, for a clean merge, the files of the closing Specifications
 * (`directories`) that the merge would not leave as they are on the branch, because the target changed
 * them too. Empty when nothing stops it. A Git older than 2.38 cannot merge without a checkout: only the
 * files of the closing Specifications are checked, and the merge itself finds the other conflicts.
 */
export async function predictMergeConflicts(
  root: string,
  source: string,
  target: string,
  directories: readonly string[],
): Promise<readonly string[]> {
  const merged = await simulateMerge(
    root,
    { ours: target, theirs: source },
    { settings: KEEP_ADDED_FILES_IN_PLACE },
  );
  if ('failed' in merged) {
    return changedByTarget(root, source, target, directories);
  }

  return merged.isClean ? diffPaths(root, [merged.tree, source], directories) : merged.conflicts;
}

/** The files of `directories` the target changed and the branch does not have in that content. */
export async function changedByTarget(
  root: string,
  source: string,
  target: string,
  directories: readonly string[],
): Promise<readonly string[]> {
  const { incoming } = await readBranchContents(root, target, source);

  return incoming.filter((path) =>
    directories.some((directory) => path.startsWith(directory + '/')),
  );
}
