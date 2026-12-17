import {
  COMMIT_PATCH_HARD_BYTES,
  COMMIT_PATCH_THRESHOLD_BYTES,
  type CommitFilePatch,
  type CommitPatches,
  type CommitPatchesRequest,
} from '@nevo/specflow-contracts/documents';

import { GitCapabilityError } from '../../../git/errors';
import { OUTPUT_LIMIT_REASON } from '../../../git/process';
import { DocumentError } from '../../../specs/document-rules/errors';
import {
  diffTreeOf,
  gitFailureCause,
  literalPathspec,
  readCommitParent,
  readGit,
  readSettingsKey,
} from './git';
import { filePatchOf } from './parse';

/** Patch processes one request runs at a time. */
const CONCURRENCY = 4;
/** The deadline of one file's patch: the default read, and a full read of up to 16 MiB. */
const PATCH_TIMEOUT_MS = 10_000;
const FULL_PATCH_TIMEOUT_MS = 30_000;

async function inBatches<T, R>(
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
 * The unified patches of files of the commit `sha` in the repository of `root`, in the request's
 * order. Each file is one `git diff-tree -p` limited to its paths (`previousPath` and `path`); its
 * patch is the part whose headers name exactly those paths (`filePatchOf`), so no manifest is read
 * again. A file the commit does not change as named is `missing`; a patch over 256 KiB is
 * `too-large` (`threshold`) unless the request is `full`, and over 16 MiB always (`hard`); a file
 * whose read fails is `unavailable` with its cause, never the whole batch. `COMMIT_NOT_FOUND` when
 * the repository has no such commit; `COMMIT_READ_STALE` when the read key of the repository is no
 * longer the request's `readKey` (the manifest's): its answers may differ from the manifest's. The
 * request is validated by the caller. Reads only.
 */
export async function readCommitFilePatches(
  root: string,
  sha: string,
  request: CommitPatchesRequest,
): Promise<CommitPatches> {
  const parent = await readCommitParent(root, sha);
  const full = request.full === true;
  const limit = full ? COMMIT_PATCH_HARD_BYTES : COMMIT_PATCH_THRESHOLD_BYTES;

  const files = await inBatches(
    request.files,
    CONCURRENCY,
    async ({ path, previousPath }): Promise<CommitFilePatch> => {
      try {
        const output = await readGit(
          root,
          [
            ...diffTreeOf(sha, parent, ['-p', '-U3']),
            '--',
            ...(previousPath !== undefined ? [previousPath, path] : [path]).map(literalPathspec),
          ],
          { maxOutputBytes: limit, timeoutMs: full ? FULL_PATCH_TIMEOUT_MS : PATCH_TIMEOUT_MS },
        );
        const patch = filePatchOf(output, path, previousPath);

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
    },
  );

  // Taken after the reads: a setting changed before or during them is caught here, and one changed
  // later by the next request.
  if ((await readSettingsKey(root)) !== request.readKey) {
    throw new DocumentError(
      'COMMIT_READ_STALE',
      "The repository's diff settings changed since the manifest was read; read it again.",
    );
  }

  return { sha, files };
}
