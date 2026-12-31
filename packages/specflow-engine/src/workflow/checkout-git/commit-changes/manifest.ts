import type {
  CommitChangedFile,
  CommitChanges,
  RangeChanges,
} from '@nevo/specflow-contracts/documents';

import { GitCapabilityError } from '../../../git/errors';
import { sha256Hex } from '../../../hash';
import { createLocalGitClient } from '../../../version-control/git/client';
import { isSpecFlowRecord } from '../../agent/history/records';
import { diffTreeOf, readCommitParent, readGit, readSettingsKey } from './git';
import {
  parseBlobContents,
  parseDiffTree,
  parseObjectSizes,
  UNEXPECTED_OUTPUT_REASON,
  type DiffTreeChange,
  type LinkTarget,
} from './parse';

const SYMLINK_MODE = '120000';
const GITLINK_MODE = '160000';

/** Every changed path of the commit compared with `parent` (its first parent, a range's base), with its line counts. */
async function readDiffTree(
  root: string,
  sha: string,
  parent: string | null,
): Promise<DiffTreeChange[]> {
  return parseDiffTree(await readGit(root, diffTreeOf(sha, parent, ['-z', '--raw', '--numstat'])));
}

/**
 * An opaque, stable identity of the repository of `root`: a digest of its common Git directory
 * (`git rev-parse --git-common-dir`, resolved like `LocalGitClient.inspectRepository`), so every
 * worktree of one repository has the same identity and no two repositories share one.
 */
export async function repositoryIdentity(root: string): Promise<string> {
  return sha256Hex(await createLocalGitClient(root).inspectRepository()).slice(0, 32);
}

function objectOf(mode: string | undefined): CommitChangedFile['object'] {
  return mode === SYMLINK_MODE ? 'symlink' : mode === GITLINK_MODE ? 'submodule' : 'file';
}

/** A manifest without what it compares: a commit's (`sha`, `parent`) or a range's (`base`, `head`). */
type ManifestBody = Omit<CommitChanges, 'sha' | 'parent'>;

/**
 * The manifest of the commit `sha` in the repository of `root`, compared with its first parent:
 * every changed file with its status, line counts, modes, what it holds, the sizes of binary blobs,
 * symbolic link targets and gitlink ids, and whether it is a SpecFlow record of the Specification
 * folder `directory` (`isSpecFlowRecord`; without one no file is). A file whose path or previous path `isHidden` names is
 * listed `hidden` with its paths, status, object and kind alone: no line counts, modes, sizes,
 * link targets or gitlink ids, and none of its objects is read. `COMMIT_NOT_FOUND` when the
 * repository has no such commit. Reads only. `readKey` is taken before the changes are read, so a
 * setting changed during the read makes the next patches request stale rather than leaving it
 * unnoticed.
 */
export async function readCommitManifest(
  root: string,
  sha: string,
  directory: string | undefined,
  isHidden: (path: string) => boolean,
): Promise<CommitChanges> {
  const [parent, readKey] = await Promise.all([readCommitParent(root, sha), readSettingsKey(root)]);

  return { sha, parent, ...(await readManifest(root, sha, parent, readKey, directory, isHidden)) };
}

/**
 * The manifest of the range `base`..`head` (#428 B4): the tree of `head` compared with the tree of
 * `base`, read exactly as a commit's ({@link readCommitManifest}), with attributes from `head`'s
 * tree. `COMMIT_NOT_FOUND` when either is not a commit of the repository.
 */
export async function readRangeManifest(
  root: string,
  base: string,
  head: string,
  directory: string | undefined,
  isHidden: (path: string) => boolean,
): Promise<RangeChanges> {
  const [, , readKey] = await Promise.all([
    readCommitParent(root, base),
    readCommitParent(root, head),
    readSettingsKey(root),
  ]);

  return { base, head, ...(await readManifest(root, head, base, readKey, directory, isHidden)) };
}

/** What the sides of a changed file hold, where the line counts do not say it. */
export interface HeldSides {
  /** Sizes of the two contents of a binary file. */
  readonly oldSize?: number;
  readonly newSize?: number;
  /** Targets of the sides that are a symbolic link. */
  readonly oldLink?: LinkTarget;
  readonly newLink?: LinkTarget;
}

/** One side of a changed file: the object Git compared. */
type Side = 'old' | 'new';

/** What the objects of the `sides` hold, read from the repository. */
export async function readHeldSides(
  root: string,
  changes: readonly DiffTreeChange[],
  sides: readonly Side[],
): Promise<(change: DiffTreeChange) => HeldSides> {
  const objectOn = (change: DiffTreeChange, side: Side) =>
    side === 'old'
      ? { mode: change.oldMode, object: change.oldObject }
      : { mode: change.newMode, object: change.newObject };
  const sized = new Set<string>();
  const links = new Set<string>();
  for (const change of changes) {
    for (const side of sides) {
      const { mode, object } = objectOn(change, side);
      if (mode === undefined || object === undefined || mode === GITLINK_MODE) {
        continue;
      }

      if (mode === SYMLINK_MODE) {
        links.add(object);
      } else if (change.binary) {
        sized.add(object);
      }
    }
  }

  const [sizes, targets] = await Promise.all([
    sized.size > 0
      ? readGit(root, ['cat-file', '--batch-check'], { stdin: [...sized].join('\n') + '\n' }).then(
          parseObjectSizes,
        )
      : new Map<string, number>(),
    links.size > 0
      ? readGit(root, ['cat-file', '--batch'], { stdin: [...links].join('\n') + '\n' }).then(
          (output) => parseBlobContents(output, [...links]),
        )
      : new Map<string, LinkTarget>(),
  ]);
  const required = <T>(map: ReadonlyMap<string, T>, object: string): T => {
    const value = map.get(object);
    if (value === undefined) {
      throw new GitCapabilityError(
        'GIT_OPERATION_FAILED',
        'A changed object is missing.',
        UNEXPECTED_OUTPUT_REASON,
      );
    }

    return value;
  };

  return (change) => {
    const held: { -readonly [Key in keyof HeldSides]: HeldSides[Key] } = {};
    for (const side of sides) {
      const { mode, object } = objectOn(change, side);
      if (mode === undefined || object === undefined || mode === GITLINK_MODE) {
        continue;
      }

      if (mode === SYMLINK_MODE) {
        held[`${side}Link`] = required(targets, object);
      } else if (change.binary) {
        held[`${side}Size`] = required(sizes, object);
      }
    }

    return held;
  };
}

/** Whether `isHidden` names a side of the change: it is then listed without its details. */
export function isHiddenChange(
  { path, previousPath }: DiffTreeChange,
  isHidden: (path: string) => boolean,
): boolean {
  return isHidden(path) || (previousPath !== undefined && isHidden(previousPath));
}

/** A changed file as a manifest lists it; `held` absent: hidden, so with nothing it holds. */
export function changedFileOf(
  change: DiffTreeChange,
  directory: string | undefined,
  held: HeldSides | undefined,
): CommitChangedFile {
  const { oldMode, newMode, oldObject, newObject } = change;
  const object = objectOf(change.status === 'D' ? oldMode : newMode);
  const kind =
    directory !== undefined && isSpecFlowRecord(change.path, directory)
      ? 'specflow-record'
      : 'code';
  const named = {
    path: change.path,
    ...(change.previousPath !== undefined ? { previousPath: change.previousPath } : {}),
    status: change.status,
  };
  if (held === undefined) {
    return { ...named, additions: 0, deletions: 0, binary: false, object, kind, hidden: true };
  }

  const { oldSize, newSize, oldLink, newLink } = held;
  const oldGitlink = oldMode === GITLINK_MODE ? oldObject : undefined;
  const newGitlink = newMode === GITLINK_MODE ? newObject : undefined;

  return {
    ...named,
    additions: change.additions,
    deletions: change.deletions,
    binary: change.binary,
    ...(oldMode !== undefined ? { oldMode } : {}),
    ...(newMode !== undefined ? { newMode } : {}),
    object,
    ...(oldSize !== undefined ? { oldSize } : {}),
    ...(newSize !== undefined ? { newSize } : {}),
    ...(oldMode === GITLINK_MODE || newMode === GITLINK_MODE
      ? {
          submodule: {
            ...(oldGitlink !== undefined ? { old: oldGitlink } : {}),
            ...(newGitlink !== undefined ? { new: newGitlink } : {}),
          },
        }
      : {}),
    ...(oldLink || newLink
      ? {
          symlink: {
            ...(oldLink ? { oldTarget: oldLink.target } : {}),
            ...(newLink ? { newTarget: newLink.target } : {}),
            ...(oldLink?.truncated || newLink?.truncated ? { truncated: true as const } : {}),
          },
        }
      : {}),
    kind,
  };
}

/** The totals of a manifest: every file, and the lines of the ones that are not hidden. */
export function totalsOf(files: readonly CommitChangedFile[]): CommitChanges['totals'] {
  return {
    files: files.length,
    additions: files.reduce((sum, file) => sum + file.additions, 0),
    deletions: files.reduce((sum, file) => sum + file.deletions, 0),
  };
}

async function readManifest(
  root: string,
  sha: string,
  parent: string | null,
  readKey: string,
  directory: string | undefined,
  isHidden: (path: string) => boolean,
): Promise<ManifestBody> {
  const [repository, changes] = await Promise.all([
    repositoryIdentity(root),
    readDiffTree(root, sha, parent),
  ]);
  const shown = changes.filter((change) => !isHiddenChange(change, isHidden));
  const heldBy = await readHeldSides(root, shown, ['old', 'new']);
  const files = changes.map((change) =>
    changedFileOf(change, directory, isHiddenChange(change, isHidden) ? undefined : heldBy(change)),
  );

  return { repository, readKey, totals: totalsOf(files), files };
}
