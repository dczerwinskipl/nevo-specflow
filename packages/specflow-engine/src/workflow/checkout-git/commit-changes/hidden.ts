import { readGitBlob } from '../../../git/blob';
import { readGit } from './git';

/** Where the rules that hide files are: in the folder `root`, or in the last commit of a branch. */
export interface HidingRules {
  readonly root: string;
  /** Absent: the files of the folder itself. */
  readonly commit?: string;
}

/**
 * Which repository paths are hidden from the reader of a commit's changes, for the checkout root
 * the commit is read in, or for a `commit` of it (the Runtime's file exclusions: its sensitive file
 * rules and the `.nevoignore` there). A hidden file is listed without its details and its patch is
 * never read.
 */
export type HiddenCommitPaths = (
  root: string,
  commit?: string,
) => Promise<(path: string) => boolean>;

/** What `hidden` hides by any of `rules`. */
export async function hiddenIn(
  rules: readonly HidingRules[],
  hidden: HiddenCommitPaths,
): Promise<(path: string) => boolean> {
  const all = await Promise.all(rules.map(({ root, commit }) => hidden(root, commit)));

  return (path) => all.some((isHidden) => isHidden(path));
}

/**
 * The text of the regular file `path` in `commit`; `undefined`: it has none, or one larger than
 * `maxBytes`. A read that fails throws `GitCapabilityError`.
 */
export async function readCommittedFile(
  root: string,
  commit: string,
  path: string,
  maxBytes: number,
): Promise<string | undefined> {
  const listed = await readGit(root, ['ls-tree', '-z', '-l', '--full-tree', commit, '--', path]);
  // Git lists a blob it does not have with a size that is no number; reading it then fails.
  const [, id, size] = /^100\d{3} blob ([a-f0-9]+) +(\S+)\t/u.exec(listed) ?? [];

  return id === undefined || Number(size) > maxBytes
    ? undefined
    : (await readGitBlob(root, id, maxBytes)).toString('utf8');
}
