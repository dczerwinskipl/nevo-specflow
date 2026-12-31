/**
 * Which repository paths are hidden from the reader of a commit's changes, for the checkout root
 * the commit is read in (the Runtime's file exclusions: its sensitive file rules and the root's
 * `.nevoignore`). A hidden file is listed without its details and its patch is never read.
 */
export type HiddenCommitPaths = (root: string) => Promise<(path: string) => boolean>;

/** What `hidden` hides by the rules of any of `folders`. */
export async function hiddenIn(
  folders: readonly string[],
  hidden: HiddenCommitPaths,
): Promise<(path: string) => boolean> {
  const rules = await Promise.all(folders.map(hidden));

  return (path) => rules.some((isHidden) => isHidden(path));
}
