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
async function repositoryIdentity(root: string): Promise<string> {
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
 * folder `directory` (`isSpecFlowRecord`). A file whose path or previous path `isHidden` names is
 * listed `hidden` with its paths, status, object and kind alone: no line counts, modes, sizes,
 * link targets or gitlink ids, and none of its objects is read. `COMMIT_NOT_FOUND` when the
 * repository has no such commit. Reads only. `readKey` is taken before the changes are read, so a
 * setting changed during the read makes the next patches request stale rather than leaving it
 * unnoticed.
 */
export async function readCommitManifest(
  root: string,
  sha: string,
  directory: string,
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
  directory: string,
  isHidden: (path: string) => boolean,
): Promise<RangeChanges> {
  const [, , readKey] = await Promise.all([
    readCommitParent(root, base),
    readCommitParent(root, head),
    readSettingsKey(root),
  ]);

  return { base, head, ...(await readManifest(root, head, base, readKey, directory, isHidden)) };
}

async function readManifest(
  root: string,
  sha: string,
  parent: string | null,
  readKey: string,
  directory: string,
  isHidden: (path: string) => boolean,
): Promise<ManifestBody> {
  const [repository, changes] = await Promise.all([
    repositoryIdentity(root),
    readDiffTree(root, sha, parent),
  ]);
  const hidden = new Set(
    changes.filter(
      (change) =>
        isHidden(change.path) ||
        (change.previousPath !== undefined && isHidden(change.previousPath)),
    ),
  );

  const sized = new Set<string>();
  const links = new Set<string>();
  for (const change of changes) {
    if (hidden.has(change)) {
      continue;
    }

    for (const [mode, object] of [
      [change.oldMode, change.oldObject],
      [change.newMode, change.newObject],
    ] as const) {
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

  const files = changes.map((change): CommitChangedFile => {
    const { oldMode, newMode, oldObject, newObject } = change;
    const held = objectOf(change.status === 'D' ? oldMode : newMode);
    const kind = isSpecFlowRecord(change.path, directory) ? 'specflow-record' : 'code';
    if (hidden.has(change)) {
      return {
        path: change.path,
        ...(change.previousPath !== undefined ? { previousPath: change.previousPath } : {}),
        status: change.status,
        additions: 0,
        deletions: 0,
        binary: false,
        object: held,
        kind,
        hidden: true,
      };
    }

    const sizeOf = (mode: string | undefined, object: string | undefined) =>
      change.binary && object !== undefined && mode !== SYMLINK_MODE && mode !== GITLINK_MODE
        ? required(sizes, object)
        : undefined;
    const oldSize = sizeOf(oldMode, oldObject);
    const newSize = sizeOf(newMode, newObject);
    const gitlink = oldMode === GITLINK_MODE || newMode === GITLINK_MODE;
    const oldLink = oldMode === SYMLINK_MODE ? required(targets, oldObject!) : undefined;
    const newLink = newMode === SYMLINK_MODE ? required(targets, newObject!) : undefined;

    return {
      path: change.path,
      ...(change.previousPath !== undefined ? { previousPath: change.previousPath } : {}),
      status: change.status,
      additions: change.additions,
      deletions: change.deletions,
      binary: change.binary,
      ...(oldMode !== undefined ? { oldMode } : {}),
      ...(newMode !== undefined ? { newMode } : {}),
      object: held,
      ...(oldSize !== undefined ? { oldSize } : {}),
      ...(newSize !== undefined ? { newSize } : {}),
      ...(gitlink
        ? {
            submodule: {
              ...(oldMode === GITLINK_MODE ? { old: oldObject! } : {}),
              ...(newMode === GITLINK_MODE ? { new: newObject! } : {}),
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
  });

  return {
    repository,
    readKey,
    totals: {
      files: files.length,
      additions: files.reduce((sum, file) => sum + file.additions, 0),
      deletions: files.reduce((sum, file) => sum + file.deletions, 0),
    },
    files,
  };
}
