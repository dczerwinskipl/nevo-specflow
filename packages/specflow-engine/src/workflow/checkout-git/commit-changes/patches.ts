import {
  COMMIT_PATCH_HARD_BYTES,
  COMMIT_PATCH_THRESHOLD_BYTES,
  type CommitFilePatch,
  type CommitPatches,
  type CommitPatchesRequest,
  type RangePatches,
} from '@nevo/specflow-contracts/documents';

import { GitCapabilityError } from '../../../git/errors';
import { OUTPUT_LIMIT_REASON, type GitReadOptions } from '../../../git/process';
import { DocumentError } from '../../../specs/document-rules/errors';
import {
  diffTreeOf,
  gitFailureCause,
  literalPathspec,
  readCommitParent,
  readGit,
  readSettingsKey,
} from './git';
import { filePatchOf, parseRenamesAndCopies } from './parse';

/** Patch processes one request runs at a time. */
export const PATCH_CONCURRENCY = 4;
/** The deadline of one file's patch: the default read, and a full read of up to 16 MiB. */
const PATCH_TIMEOUT_MS = 10_000;
const FULL_PATCH_TIMEOUT_MS = 30_000;

export async function inBatches<T, R>(
  items: readonly T[],
  limit: number,
  read: (item: T) => Promise<R>,
): Promise<R[]> {
  const results: R[] = new Array<R>(items.length);
  let next = 0;
  const worker = async (): Promise<void> => {
    while (next < items.length) {
      const index = next++;
      results[index] = await read(items[index]!);
    }
  };

  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));

  return results;
}

/**
 * The paths of a comparison (`compare`: the Git command, with `-z --name-status`) whose patch shows the content of a hidden file without naming it:
 * each path of a rename that `isHidden` names on either side (a renamed file's source alone reads
 * as deleted, its destination alone as created), and the destination of a copy from or to a hidden
 * path. One read of the whole comparison: a request may name either path alone.
 */
export async function pathsPairedWithHidden(
  root: string,
  compare: readonly string[],
  isHidden: (path: string) => boolean,
): Promise<ReadonlySet<string>> {
  const pairs = parseRenamesAndCopies(await readGit(root, compare));
  const paired = new Set<string>();
  for (const { status, previousPath, path } of pairs) {
    if (isHidden(previousPath) || isHidden(path)) {
      paired.add(path);
      if (status === 'R') {
        paired.add(previousPath);
      }
    }
  }

  return paired;
}

/**
 * The unified patches of files of the commit `sha` in the repository of `root`, in the request's
 * order. Each file is one `git diff-tree -p` limited to its paths (`previousPath` and `path`); its
 * patch is the part whose headers name exactly those paths (`filePatchOf`), so no manifest is read
 * again. A file the commit does not change as named is `missing`; a patch over 256 KiB is
 * `too-large` (`threshold`) unless the request is `full`, and over 16 MiB always (`hard`); a file
 * whose read fails is `unavailable` with its cause, never the whole batch. A hidden file (a path or
 * previous path `isHidden` names, or paired with one by a rename or copy of the commit) is
 * `missing`, as an unknown file is, and its patch is never read. `COMMIT_NOT_FOUND` when
 * the repository has no such commit; `COMMIT_READ_STALE` when the read key of the repository is no
 * longer the request's `readKey` (the manifest's): its answers may differ from the manifest's. The
 * request is validated by the caller. Reads only.
 */
export async function readCommitFilePatches(
  root: string,
  sha: string,
  request: CommitPatchesRequest,
  isHidden: (path: string) => boolean,
): Promise<CommitPatches> {
  const parent = await readCommitParent(root, sha);

  return { sha, files: await readFilePatches(root, sha, parent, request, isHidden) };
}

/**
 * The unified patches of files of the range `base`..`head` (#428 B4), read exactly as a commit's
 * ({@link readCommitFilePatches}) with `base` in place of the first parent. `COMMIT_NOT_FOUND` when
 * either is not a commit of the repository.
 */
export async function readRangeFilePatches(
  root: string,
  base: string,
  head: string,
  request: CommitPatchesRequest,
  isHidden: (path: string) => boolean,
): Promise<RangePatches> {
  await Promise.all([readCommitParent(root, base), readCommitParent(root, head)]);

  return { base, head, files: await readFilePatches(root, head, base, request, isHidden) };
}

/** The pathspecs of one file of a comparison: both sides of a rename or copy. */
export const pathspecsOf = (path: string, previousPath: string | undefined): string[] =>
  (previousPath !== undefined ? [previousPath, path] : [path]).map(literalPathspec);

/**
 * One file's patch within the limits of a request, or why there is none. `read` runs Git with the
 * limits it is given; `undefined` from it: there is no such change.
 */
export async function readFilePatch(
  path: string,
  full: boolean,
  read: (options: GitReadOptions) => Promise<string | undefined>,
): Promise<CommitFilePatch> {
  const limit = full ? COMMIT_PATCH_HARD_BYTES : COMMIT_PATCH_THRESHOLD_BYTES;
  try {
    const patch = await read({
      maxOutputBytes: limit,
      timeoutMs: full ? FULL_PATCH_TIMEOUT_MS : PATCH_TIMEOUT_MS,
    });

    return patch === undefined
      ? { path, state: 'missing' }
      : { path, state: 'patch', patch, bytes: Buffer.byteLength(patch, 'utf8') };
  } catch (error) {
    if (!(error instanceof GitCapabilityError)) {
      throw error;
    }

    return error.reason === OUTPUT_LIMIT_REASON
      ? { path, state: 'too-large', limit: full ? 'hard' : 'threshold', limitBytes: limit }
      : { path, state: 'unavailable', cause: gitFailureCause(error) };
  }
}

async function readFilePatches(
  root: string,
  sha: string,
  parent: string | null,
  request: CommitPatchesRequest,
  isHidden: (path: string) => boolean,
): Promise<CommitFilePatch[]> {
  const paired = await pathsPairedWithHidden(
    root,
    diffTreeOf(sha, parent, ['-z', '--name-status']),
    isHidden,
  );
  const hidden = (path: string | undefined) =>
    path !== undefined && (isHidden(path) || paired.has(path));
  const files = await inBatches(
    request.files,
    PATCH_CONCURRENCY,
    async ({ path, previousPath }): Promise<CommitFilePatch> =>
      hidden(path) || hidden(previousPath)
        ? { path, state: 'missing' }
        : readFilePatch(path, request.full === true, async (options) =>
            filePatchOf(
              await readGit(
                root,
                [
                  ...diffTreeOf(sha, parent, ['-p', '-U3']),
                  '--',
                  ...pathspecsOf(path, previousPath),
                ],
                options,
              ),
              path,
              previousPath,
            ),
          ),
  );

  // Taken after the reads: a setting changed before or during them is caught here, and one changed
  // later by the next request.
  if ((await readSettingsKey(root)) !== request.readKey) {
    throw new DocumentError(
      'COMMIT_READ_STALE',
      "The repository's diff settings changed since the manifest was read; read it again.",
    );
  }

  return files;
}
