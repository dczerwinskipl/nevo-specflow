import { create, windowedFiniteBatchScheduler } from '@yornaath/batshit';
import {
  COMMIT_PATCHES_BATCH_MAX,
  type CommitChangedFile,
  type CommitFilePatch,
} from '@nevo/specflow-contracts/documents';
import { isApiError } from '../../../../api';
import { readSourcePatches, type ChangesManifest, type CommitChangesApi } from '../api';
import { sourceRevision, type ChangesSource } from '../source';

/** Reads asked for within this window join one patches request. */
export const PATCH_BATCH_WINDOW_MS = 20;

/** A file's patch as the viewer keeps it: every answer of the Runtime but a per-file failure. */
export type FilePatch = Exclude<CommitFilePatch, { readonly state: 'unavailable' }>;

/**
 * The Runtime could not read this one file's patch (`unavailable`, with its `cause`); the other
 * files of the batch were read. A failure of the file's read, never a cached answer: the file's
 * Retry reads it again.
 */
export class PatchUnavailableError extends Error {
  constructor(
    readonly path: string,
    readonly reason: string,
  ) {
    super(`patch unavailable: ${reason}`);
    this.name = 'PatchUnavailableError';
  }
}

/**
 * Reads the patches of one source (a commit, a range) of one repository. Batched reads of up to 15 files: every read
 * asked for within 20 ms joins one request, and a full batch leaves at once. A full read (Load
 * diff) is one file alone, past the size threshold.
 */
export interface PatchReader {
  /** The repository the manifest was read in: part of every patch's cache identity. */
  readonly repository: string;
  /** The manifest's read key: sent with every request and part of every patch's cache identity. */
  readonly readKey: string;
  /** The commits read (`sourceRevision`): part of every patch's cache identity. */
  readonly revision: string;
  read(file: CommitChangedFile, full: boolean, signal?: AbortSignal): Promise<FilePatch>;
}

/**
 * One reader (and one batcher) per manifest. When the Runtime refuses a request because the
 * repository's read key is no longer the manifest's (`COMMIT_READ_STALE`: its local diff settings
 * changed), `onStale` is called once, to read the manifest again: its new key makes a new reader,
 * so a manifest and the patches shown with it are always read under the same settings.
 */
export function createPatchReader(
  api: CommitChangesApi,
  source: ChangesSource,
  manifest: ChangesManifest,
  onStale: () => void,
): PatchReader {
  const { repository, readKey } = manifest;
  const revision = sourceRevision(source);
  let stale = false;
  const request = async (
    files: { path: string; previousPath?: string }[],
    full: boolean,
    signal?: AbortSignal,
  ) => {
    try {
      return await readSourcePatches(
        api,
        source,
        { readKey, files, ...(full ? { full } : {}) },
        signal,
      );
    } catch (error) {
      if (!stale && isApiError(error) && error.code === 'COMMIT_READ_STALE') {
        stale = true;
        onStale();
      }

      throw error;
    }
  };

  // The Engine reads a rename or copy without its previous path as a created file: every request
  // names a file as the manifest does.
  const previousPaths = new Map<string, string>();
  for (const file of manifest.files) {
    if (file.previousPath !== undefined) {
      previousPaths.set(file.path, file.previousPath);
    }
  }

  const named = (path: string) => {
    const previousPath = previousPaths.get(path);

    return previousPath === undefined ? { path } : { path, previousPath };
  };

  // batshit 0.14.0 (the latest release) marked the wrong batch settled, so a settled batch and its
  // patches stayed in its queue for the batcher's life: `patches/@yornaath__batshit@0.14.0.patch`.
  const batcher = create<readonly CommitFilePatch[], string, CommitFilePatch>({
    name: `commit-patches:${repository}:${revision}`,
    // One file's cancellation never aborts the request the other files share: the batch is not
    // bound to a query's signal, and what it reads lands in the cache.
    fetcher: (paths, signal) => request(paths.map(named), false, signal),
    // A path the answer leaves out is not a change of this commit: `missing`, never undefined.
    resolver: (files, path) =>
      files.find((file) => file.path === path) ?? { path, state: 'missing' },
    scheduler: windowedFiniteBatchScheduler({
      windowMs: PATCH_BATCH_WINDOW_MS,
      maxBatchSize: COMMIT_PATCHES_BATCH_MAX,
    }),
  });

  const settle = (answer: CommitFilePatch): FilePatch => {
    if (answer.state === 'unavailable') {
      throw new PatchUnavailableError(answer.path, answer.cause);
    }

    return answer;
  };

  return {
    repository,
    readKey,
    revision,
    read: async (file, full, signal) => {
      if (!full) {
        return settle(await batcher.fetch(file.path));
      }

      const answer = await request([named(file.path)], true, signal);

      return settle(answer[0] ?? { path: file.path, state: 'missing' });
    },
  };
}
