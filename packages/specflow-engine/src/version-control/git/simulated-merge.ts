import { executeGit, PATH_LIST_MAX_OUTPUT_BYTES, type GitCommandResult } from '../../git/process';
import { currentScratchObjects } from '../../git/scratch-objects';

/** `git merge-tree --write-tree` came with Git 2.38; an older one, or one without an option, says 129. */
export const UNKNOWN_OPTION = 129;

export interface SimulatedMerge {
  /** The files after the merge, with conflict markers where it conflicts. */
  readonly tree: string;
  readonly isClean: boolean;
  /** The files Git reports conflicts in. */
  readonly conflicts: readonly string[];
}

/**
 * Merges `theirs` into `ours` without a ref or a checkout. The tree and the merged files are written as
 * objects: to the repository, or in `withScratchObjects` to a folder that is removed. A merge driver of
 * the configuration runs in the checkout, as in every merge.
 */
export async function simulateMerge(
  root: string,
  { ours, theirs }: { readonly ours: string; readonly theirs: string },
  {
    settings = [],
    options = [],
    timeoutMs,
  }: {
    /** Options of `git` itself. */
    readonly settings?: readonly string[];
    readonly options?: readonly string[];
    readonly timeoutMs?: number;
  } = {},
): Promise<SimulatedMerge | { readonly failed: GitCommandResult }> {
  const result = await executeGit(
    root,
    [
      ...settings,
      ...(currentScratchObjects()?.runsFilters === false ? ['-c', 'merge.renormalize=false'] : []),
      'merge-tree',
      '--write-tree',
      ...options,
      '--name-only',
      '--no-messages',
      '-z',
      ours,
      theirs,
    ],
    {
      makesObjects: true,
      maxOutputBytes: PATH_LIST_MAX_OUTPUT_BYTES,
      ...(timeoutMs !== undefined ? { timeoutMs } : {}),
    },
  );
  const [tree, ...conflicts] = result.stdout.split('\0').filter(Boolean);

  return (result.exitCode === 0 || result.exitCode === 1) && tree !== undefined
    ? { tree, isClean: result.exitCode === 0, conflicts }
    : { failed: result };
}
