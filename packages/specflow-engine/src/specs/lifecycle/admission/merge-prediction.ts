import { executeGit, PATH_LIST_MAX_OUTPUT_BYTES } from '../../../git/process';
import { KEEP_ADDED_FILES_IN_PLACE } from '../../../version-control/git/integration-scratch';
import { diffPaths } from './branch-contents';

/**
 * The paths that would stop the merge of `source` into `target`, found without touching a ref or a
 * checkout: the merge conflicts, or, for a clean merge, the files of the closing Specifications
 * (`directories`) that the merge would not leave as they are on the branch, because the target changed
 * them too. Empty when nothing stops it, and with a Git older than 2.38, which cannot merge without
 * a checkout: the merge itself then finds the conflict.
 */
export async function predictMergeConflicts(
  root: string,
  source: string,
  target: string,
  directories: readonly string[],
): Promise<readonly string[]> {
  const merged = await executeGit(
    root,
    [
      ...KEEP_ADDED_FILES_IN_PLACE,
      'merge-tree',
      '--write-tree',
      '--name-only',
      '--no-messages',
      '-z',
      target,
      source,
    ],
    { maxOutputBytes: PATH_LIST_MAX_OUTPUT_BYTES },
  );
  const [tree, ...conflicts] = merged.stdout.split('\0').filter(Boolean);
  if ((merged.exitCode !== 0 && merged.exitCode !== 1) || tree === undefined) {
    return [];
  }

  return merged.exitCode === 1 ? conflicts : diffPaths(root, [tree, source], directories);
}
