import { pathsPairedWithHidden } from '../commit-changes/patches';
import { diffIndexOf, readWorktreeBase } from './git';

/**
 * Which uncommitted files of the checkout at `root` are never shown: those `isHidden` names, and those
 * Git pairs with one of them as renamed or copied, since their content is the hidden one's.
 */
export async function hiddenWithPairs(
  root: string,
  tree: string,
  isHidden: (path: string) => boolean,
): Promise<(path: string) => boolean> {
  const paired = await pathsPairedWithHidden(
    root,
    diffIndexOf(tree, ['-z', '--name-status']),
    isHidden,
  );

  return (path) => isHidden(path) || paired.has(path);
}

/** {@link hiddenWithPairs} against the last commit: the files the manifest lists as hidden. */
export async function readHiddenWorktreeFiles(
  root: string,
  isHidden: (path: string) => boolean,
): Promise<(path: string) => boolean> {
  return hiddenWithPairs(root, (await readWorktreeBase(root)).tree, isHidden);
}
