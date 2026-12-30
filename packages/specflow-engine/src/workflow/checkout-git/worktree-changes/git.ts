import { sha256Hex } from '../../../hash';
import { PATH_LIST_MAX_OUTPUT_BYTES } from '../../../git/process';
import { refCommit } from '../../../version-control/git/ref-commit';
import { COMPARE_OPTIONS, readGit, readSettingsKey } from '../commit-changes/git';
import { parseDiffIndex, type DiffTreeChange } from '../commit-changes/parse';

/** The two letters of `git status` for a path in conflict. */
const UNMERGED = new Set(['DD', 'AU', 'UD', 'UA', 'DU', 'AA', 'UU']);

/** What the uncommitted files are compared with. */
export interface WorktreeBase {
  /** The last commit; the empty tree before the first one. */
  readonly tree: string;
  /** Digest of {@link tree} and the settings a diff depends on (`readSettingsKey`). */
  readonly readKey: string;
}

export async function readWorktreeBase(root: string): Promise<WorktreeBase> {
  const [head, settings] = await Promise.all([refCommit(root, 'HEAD'), readSettingsKey(root)]);
  const tree =
    head ?? (await readGit(root, ['hash-object', '-t', 'tree', '--stdin'], { stdin: '' })).trim();

  return { tree, readKey: sha256Hex(JSON.stringify([settings, tree])).slice(0, 32) };
}

/** The uncommitted paths of a checkout. */
export interface UncommittedPaths {
  /** Known to Git: in the last commit or in the index. */
  readonly tracked: ReadonlySet<string>;
  readonly unmerged: ReadonlySet<string>;
  /** Of {@link tracked}: gone from the index or from disk, and not in conflict. */
  readonly deleted: ReadonlySet<string>;
  /**
   * Known only on disk, ignored ones left out; a repository inside the checkout is its folder, with
   * `/` at its end. A path taken out of the index alone (`git rm --cached`) is only in
   * {@link tracked}: Git commits its deletion.
   */
  readonly untracked: readonly string[];
}

/**
 * `git status` decides which files changed. The reads of what changed in them never refresh the
 * index: `git diff` does, also without optional locks, so they are `git diff-index`, which also names
 * files that only have another time.
 */
export async function readUncommittedPaths(root: string): Promise<UncommittedPaths> {
  const output = await readGit(
    root,
    ['status', '--porcelain=v1', '-z', '--untracked-files=all', '--no-renames'],
    { maxOutputBytes: PATH_LIST_MAX_OUTPUT_BYTES },
  );
  const tracked = new Set<string>();
  const unmerged = new Set<string>();
  const deleted = new Set<string>();
  const untracked: string[] = [];
  for (const entry of output.split('\0')) {
    if (entry === '') {
      continue;
    }

    const status = entry.slice(0, 2);
    const path = entry.slice(3);
    if (status === '??') {
      untracked.push(path);
    } else {
      tracked.add(path);
      if (UNMERGED.has(status)) {
        unmerged.add(path);
      } else if (status.includes('D')) {
        deleted.add(path);
      }
    }
  }

  return { tracked, unmerged, deleted, untracked: untracked.filter((path) => !tracked.has(path)) };
}

/** `git diff-index` of `tree` and the files of the checkout, with `options` (the output format). */
export const diffIndexOf = (tree: string, options: readonly string[]): string[] => [
  'diff-index',
  ...options,
  ...COMPARE_OPTIONS,
  tree,
];

/** The files among `uncommitted` that differ from `tree`, staged or not; the untracked are apart. */
export async function readTrackedChanges(
  root: string,
  tree: string,
  uncommitted: Promise<UncommittedPaths>,
): Promise<readonly DiffTreeChange[]> {
  const [{ tracked }, compared] = await Promise.all([
    uncommitted,
    readGit(root, diffIndexOf(tree, ['-z', '--raw', '--numstat']), {
      maxOutputBytes: PATH_LIST_MAX_OUTPUT_BYTES,
    }),
  ]);

  return parseDiffIndex(compared).filter(({ path }) => tracked.has(path));
}

/**
 * The files of the last commit that the checkout holds unchanged: those the manifest of the
 * uncommitted files does not list.
 */
export async function readUnchangedFiles(root: string): Promise<ReadonlySet<string>> {
  const { tree } = await readWorktreeBase(root);
  const uncommitted = readUncommittedPaths(root);
  const [{ unmerged, untracked }, changed, files] = await Promise.all([
    uncommitted,
    readTrackedChanges(root, tree, uncommitted),
    readGit(root, ['ls-tree', '-r', '-z', '--name-only', '--full-tree', tree], {
      maxOutputBytes: PATH_LIST_MAX_OUTPUT_BYTES,
    }),
  ]);
  const listed = new Set([...changed.map(({ path }) => path), ...unmerged, ...untracked]);

  return new Set(files.split('\0').filter((path) => path !== '' && !listed.has(path)));
}
