import { executeGit, PATH_LIST_MAX_OUTPUT_BYTES } from '../../../git/process';
import { CloseOperationError } from '../model';

const PROJECT_CONFIG = '.nevo/config.yaml';

/** What merging a branch into a commit brings to it, from the two diffs of {@link branchContents}. */
export interface BranchContents {
  /** The paths the branch changed since it left the target. */
  readonly changed: readonly string[];
  /** Those of `changed` the target does not already have with the same content. */
  readonly incoming: readonly string[];
}

/**
 * `changed` is the diff from the merge base to the source, `differing` the diff from the target to
 * the source: a path only the target changed is missing from the first, a path whose content the
 * target already has (after a squash merge, for example) from the second.
 */
export function branchContents(
  changed: readonly string[],
  differing: readonly string[],
): BranchContents {
  const different = new Set(differing);

  return { changed, incoming: changed.filter((path) => different.has(path)) };
}

/** Whether the target already has everything the branch changed; false when it changed nothing. */
export function isContained(contents: BranchContents): boolean {
  return contents.changed.length > 0 && contents.incoming.length === 0;
}

/** The incoming paths below `specs/` that belong to none of the Specifications being closed. */
export function otherSpecificationPaths(
  contents: BranchContents,
  closingSlugs: readonly string[],
): readonly string[] {
  const own = closingSlugs.flatMap((slug) => [`specs/active/${slug}/`, `specs/archive/${slug}/`]);

  return contents.incoming.filter(
    (path) => path.startsWith('specs/') && !own.some((directory) => path.startsWith(directory)),
  );
}

export function changesProjectConfig(contents: BranchContents): boolean {
  return contents.incoming.includes(PROJECT_CONFIG);
}

/**
 * Whether the target only has to catch up with its upstream: the upstream already has the whole
 * branch, or a change of the branch that a Close must not bring (a branch created from the upstream
 * has the changes other people merged there).
 */
export function isTargetBehind(
  inTarget: BranchContents,
  inUpstream: BranchContents,
  closingSlugs: readonly string[],
): boolean {
  if (inUpstream.changed.length === 0 || isContained(inUpstream)) {
    return true;
  }

  const refused = (contents: BranchContents) => [
    ...otherSpecificationPaths(contents, closingSlugs),
    ...(changesProjectConfig(contents) ? [PROJECT_CONFIG] : []),
  ];
  const own = new Set(refused(inUpstream));

  return refused(inTarget).some((path) => !own.has(path));
}

/** The paths `git diff` names for `range` (one or two commit arguments), optionally below `paths`. */
export async function diffPaths(
  root: string,
  range: readonly string[],
  paths: readonly string[] = [],
): Promise<readonly string[]> {
  const result = await executeGit(
    root,
    ['diff', '--no-ext-diff', '--no-renames', '--name-only', '-z', ...range, '--', ...paths],
    { maxOutputBytes: PATH_LIST_MAX_OUTPUT_BYTES },
  );
  if (result.exitCode !== 0) {
    throw new CloseOperationError('CLOSE_PREFLIGHT', 'The changes of the branch cannot be read.');
  }

  return result.stdout.split('\0').filter(Boolean);
}

/** Read-only: {@link branchContents} of `source` against `target`, two commits of the repository. */
export async function readBranchContents(
  root: string,
  source: string,
  target: string,
): Promise<BranchContents> {
  const [changed, differing] = await Promise.all([
    diffPaths(root, [`${target}...${source}`]),
    diffPaths(root, [target, source]),
  ]);

  return branchContents(changed, differing);
}
