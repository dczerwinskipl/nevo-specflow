import type { CommitChangedFile, CommitChanges } from '@nevo/specflow-contracts/documents';

import { GitCapabilityError } from '../../../git/errors';
import { executeGit, type GitReadOptions } from '../../../git/process';
import { sha256Hex } from '../../../hash';
import { DocumentError } from '../../../specs/document-rules/errors';
import { createLocalGitClient } from '../../../version-control/git/client';
import { isSpecFlowRecord } from '../../agent/history/records';
import {
  parseBlobContents,
  parseCommitObject,
  parseDiffTree,
  parseObjectSizes,
  type DiffTreeChange,
} from './parse';

/** The manifest's and the object reads' output cap. */
const MANIFEST_MAX_BYTES = 16 * 1024 * 1024;

/**
 * Every read is plumbing with the result fixed by these options, never by the user's Git config:
 * no replace objects, literal pathspecs, unquoted paths, no external diff or textconv, no colour.
 */
const BASE = ['--no-replace-objects', '--literal-pathspecs', '-c', 'core.quotePath=false'] as const;
export const DIFF_OPTIONS = [
  '-r',
  '-M',
  '-C',
  '--no-commit-id',
  '--no-ext-diff',
  '--no-textconv',
  '--no-color',
] as const;

const SYMLINK_MODE = '120000';
const GITLINK_MODE = '160000';

/** A read-only Git process in `root`; a non-zero exit is a failure of the repository read. */
export async function readGit(
  root: string,
  args: readonly string[],
  options: GitReadOptions = {},
): Promise<string> {
  const result = await executeGit(root, [...BASE, ...args], {
    maxOutputBytes: MANIFEST_MAX_BYTES,
    ...options,
  });
  if (result.exitCode !== 0) {
    throw new GitCapabilityError('GIT_OPERATION_FAILED', 'Git could not read the commit.');
  }

  return result.stdout;
}

/** The commit `sha` and its first parent (`null`: a root commit); `COMMIT_NOT_FOUND` without it. */
export async function readCommitParent(root: string, sha: string): Promise<string | null> {
  const found = parseCommitObject(
    await readGit(root, ['cat-file', '--batch'], { stdin: `${sha}\n` }),
    sha,
  );
  if (found.state === 'missing') {
    throw new DocumentError('COMMIT_NOT_FOUND', 'The commit is not in the repository.');
  }

  return found.parent;
}

/** The trees `diff-tree` compares: the first parent and the commit, or the empty tree (`--root`). */
export function comparedTrees(sha: string, parent: string | null): string[] {
  return parent === null ? ['--root', sha] : [parent, sha];
}

/** Every changed path of the commit compared with its first parent, with its line counts. */
export async function readDiffTree(
  root: string,
  sha: string,
  parent: string | null,
): Promise<DiffTreeChange[]> {
  return parseDiffTree(
    await readGit(root, [
      'diff-tree',
      '-z',
      '--raw',
      '--numstat',
      ...DIFF_OPTIONS,
      ...comparedTrees(sha, parent),
    ]),
  );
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

/**
 * The manifest of the commit `sha` in the repository of `root`, compared with its first parent:
 * every changed file with its status, line counts, modes, what it holds, the sizes of binary blobs,
 * symbolic link targets and gitlink ids, and whether it is a SpecFlow record of the Specification
 * folder `directory` (`isSpecFlowRecord`). `COMMIT_NOT_FOUND` when the repository has no such
 * commit. Reads only.
 */
export async function readCommitManifest(
  root: string,
  sha: string,
  directory: string,
): Promise<CommitChanges> {
  const parent = await readCommitParent(root, sha);
  const [repository, changes] = await Promise.all([
    repositoryIdentity(root),
    readDiffTree(root, sha, parent),
  ]);

  const sized = new Set<string>();
  const links = new Set<string>();
  for (const change of changes) {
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
          parseBlobContents,
        )
      : new Map<string, string>(),
  ]);
  const required = <T>(map: ReadonlyMap<string, T>, object: string): T => {
    const value = map.get(object);
    if (value === undefined) {
      throw new GitCapabilityError('GIT_OPERATION_FAILED', 'A changed object is missing.');
    }

    return value;
  };

  const files = changes.map((change): CommitChangedFile => {
    const { oldMode, newMode, oldObject, newObject } = change;
    const sizeOf = (mode: string | undefined, object: string | undefined) =>
      change.binary && object !== undefined && mode !== SYMLINK_MODE && mode !== GITLINK_MODE
        ? required(sizes, object)
        : undefined;
    const oldSize = sizeOf(oldMode, oldObject);
    const newSize = sizeOf(newMode, newObject);
    const gitlink = oldMode === GITLINK_MODE || newMode === GITLINK_MODE;
    const symlink = oldMode === SYMLINK_MODE || newMode === SYMLINK_MODE;

    return {
      path: change.path,
      ...(change.previousPath !== undefined ? { previousPath: change.previousPath } : {}),
      status: change.status,
      additions: change.additions,
      deletions: change.deletions,
      binary: change.binary,
      ...(oldMode !== undefined ? { oldMode } : {}),
      ...(newMode !== undefined ? { newMode } : {}),
      object: objectOf(change.status === 'D' ? oldMode : newMode),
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
      ...(symlink
        ? {
            symlink: {
              ...(oldMode === SYMLINK_MODE ? { oldTarget: required(targets, oldObject!) } : {}),
              ...(newMode === SYMLINK_MODE ? { newTarget: required(targets, newObject!) } : {}),
            },
          }
        : {}),
      kind: isSpecFlowRecord(change.path, directory) ? 'specflow-record' : 'code',
    };
  });

  return {
    repository,
    sha,
    parent,
    totals: {
      files: files.length,
      additions: files.reduce((sum, file) => sum + file.additions, 0),
      deletions: files.reduce((sum, file) => sum + file.deletions, 0),
    },
    files,
  };
}
