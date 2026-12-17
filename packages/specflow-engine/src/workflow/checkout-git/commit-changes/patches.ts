import {
  COMMIT_PATCH_HARD_BYTES,
  COMMIT_PATCH_THRESHOLD_BYTES,
  type CommitFilePatch,
  type CommitPatches,
  type CommitPatchesRequest,
} from '@nevo/specflow-contracts/documents';

import { GitCapabilityError } from '../../../git/errors';
import { OUTPUT_LIMIT_REASON } from '../../../git/process';
import { DIFF_OPTIONS, comparedTrees, readCommitParent, readDiffTree, readGit } from './manifest';
import { selectFilePatch } from './parse';

/** Patch processes one request runs at a time. */
const CONCURRENCY = 4;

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
 * order. A file is read only when the commit changes it as named (`path`, and `previousPath` for a
 * rename or copy), else it is `missing`; its patch over 256 KiB is `too-large` (`threshold`) unless
 * the request is `full`, and over 16 MiB always (`hard`). `COMMIT_NOT_FOUND` when the repository has
 * no such commit. The request is validated by the caller. Reads only.
 */
export async function readCommitFilePatches(
  root: string,
  sha: string,
  request: CommitPatchesRequest,
): Promise<CommitPatches> {
  const parent = await readCommitParent(root, sha);
  const changes = await readDiffTree(root, sha, parent);
  const limit = request.full === true ? COMMIT_PATCH_HARD_BYTES : COMMIT_PATCH_THRESHOLD_BYTES;

  const files = await inBatches(
    request.files,
    CONCURRENCY,
    async (file): Promise<CommitFilePatch> => {
      const change = changes.find(
        (candidate) => candidate.path === file.path && candidate.previousPath === file.previousPath,
      );
      if (change === undefined) {
        return { path: file.path, state: 'missing' };
      }

      const paths =
        change.previousPath !== undefined ? [change.previousPath, change.path] : [change.path];
      let output: string;
      try {
        output = await readGit(
          root,
          [
            'diff-tree',
            '-p',
            '-U3',
            ...DIFF_OPTIONS,
            ...comparedTrees(sha, parent),
            '--',
            ...paths,
          ],
          { maxOutputBytes: limit },
        );
      } catch (error) {
        if (error instanceof GitCapabilityError && error.reason === OUTPUT_LIMIT_REASON) {
          return {
            path: file.path,
            state: 'too-large',
            limit: request.full === true ? 'hard' : 'threshold',
            limitBytes: limit,
          };
        }

        throw error;
      }

      const patch = selectFilePatch(output);

      return { path: file.path, state: 'patch', patch, bytes: Buffer.byteLength(patch, 'utf8') };
    },
  );

  return { sha, files };
}
