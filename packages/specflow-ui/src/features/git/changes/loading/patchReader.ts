import { create, windowedFiniteBatchScheduler } from '@yornaath/batshit';
import {
  COMMIT_PATCHES_BATCH_MAX,
  type WorktreeFilePatch,
} from '@nevo/specflow-contracts/documents';
import { isApiError } from '../../../../api';
import {
  readSourcePatches,
  type ChangedFile,
  type ChangesManifest,
  type CommitChangesApi,
} from '../api';
import { sourceRevision, type ChangesSource } from '../source';

/** Reads asked for within this window join one patches request. */
export const PATCH_BATCH_WINDOW_MS = 20;

/** A file's patch as the viewer keeps it: every answer of the Runtime but a file it did not read. */
export type FilePatch = Exclude<WorktreeFilePatch, { readonly state: 'unavailable' | 'stale' }>;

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
 * An uncommitted file changed after the list was read (`stale`); the other files of the batch were
 * read. Reading it again answers the same until the list is read again, which the owner decides: the
 * file they are reading never changes by itself.
 */
export class StaleFileError extends Error {
  constructor(readonly path: string) {
    super('the file changed after the list was read');
    this.name = 'StaleFileError';
  }
}

/** The branch comparison's commits are not the current ones: a conflict is read again with it. */
export function isMovedBranch(error: unknown): boolean {
  return isApiError(error) && error.code === 'BRANCH_UPDATE_STALE';
}

/** The Runtime refused the request because the list it belongs to is not the current one. */
export function isRefusedList(error: unknown): boolean {
  return isMovedBranch(error) || (isApiError(error) && error.code === 'COMMIT_READ_STALE');
}

/**
 * Reads the patches of one source of one repository. Batched reads of up to 15 files: every read
 * asked for within 20 ms joins one request, and a full batch leaves at once. A full read (Load
 * diff) is one file alone, past the size threshold.
 */
export interface PatchReader {
  /** The repository the manifest was read in: part of every patch's cache identity. */
  readonly repository: string;
  /** The manifest's read key: sent with every request and part of every patch's cache identity. */
  readonly readKey: string;
  /**
   * What a file's patch is read from: part of its cache identity. The source's commits
   * (`sourceRevision`), or an uncommitted file's content and what Git says of it, so after the list
   * is read again only the files that changed are.
   */
  revisionOf(path: string): string;
  read(file: ChangedFile, full: boolean): Promise<FilePatch>;
  /**
   * Stops the reads on their way that nobody waits for any more: aborts each request none of whose
   * files is `wanted`, and leaves such a file out of a request not sent yet. What a
   * stopped read answers means nothing: `stopping` is told of its file first, to give up on it.
   */
  stop(
    wanted: (path: string, full: boolean) => boolean,
    stopping: (path: string, full: boolean) => void,
  ): void;
}

/** A request on its way. */
interface SentRequest {
  readonly paths: readonly string[];
  readonly full: boolean;
  readonly controller: AbortController;
}

/**
 * One reader (and one batcher) per manifest. When the Runtime refuses a request because the
 * repository's read key is no longer the manifest's (`COMMIT_READ_STALE`: its local diff settings
 * changed), `onStale` is called once, to read the manifest again: its new key makes a new reader,
 * so a manifest and the patches shown with it are always read under the same settings. The same
 * for a conflict whose branches moved ({@link isMovedBranch}): the host has the comparison to read.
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
  const sent = new Set<SentRequest>();
  /** Asked for within the batch window, not sent yet. */
  const queued = new Set<string>();
  const request = async (paths: readonly string[], full: boolean) => {
    const call: SentRequest = { paths, full, controller: new AbortController() };
    sent.add(call);
    try {
      return await readSourcePatches(
        api,
        source,
        { readKey, files: paths.map(named), ...(full ? { full } : {}) },
        call.controller.signal,
      );
    } catch (error) {
      if (!stale && isRefusedList(error)) {
        stale = true;
        onStale();
      }

      throw error;
    } finally {
      sent.delete(call);
    }
  };

  // The Engine reads a rename or copy without its previous path as a created file, and an
  // uncommitted file for its content: every request names a file as the manifest does.
  const files = new Map(manifest.files.map((file) => [file.path, file]));
  const named = (path: string) => {
    const { previousPath, content } = files.get(path) ?? {};

    return {
      path,
      ...(previousPath !== undefined ? { previousPath } : {}),
      ...(content !== undefined ? { content } : {}),
    };
  };

  const revisionOf = (path: string) => {
    if (source.kind !== 'worktree') {
      return revision;
    }

    const { status, oldMode, newMode, unmerged, content, previousPath } = files.get(path) ?? {};

    // The same content can have another diff: removed from the index, another mode, a conflict over.
    return [revision, content, status, oldMode, newMode, unmerged, previousPath].join(':');
  };

  // batshit 0.14.0 (the latest release) marked the wrong batch settled, so a settled batch and its
  // patches stayed in its queue for the batcher's life: `patches/@yornaath__batshit@0.14.0.patch`.
  const batcher = create<readonly WorktreeFilePatch[], string, WorktreeFilePatch>({
    name: `commit-patches:${repository}:${revision}`,
    // One file's cancellation never aborts the request the other files share: the batch is not
    // bound to a query's signal, and what it reads lands in the cache. Only `stop` aborts it.
    fetcher: async (paths) => {
      const asked = paths.filter((path) => queued.delete(path));

      return asked.length > 0 ? request(asked, false) : [];
    },
    // A path the answer leaves out is not a change of this commit: `missing`, never undefined.
    resolver: (answers, path) =>
      answers.find((file) => file.path === path) ?? { path, state: 'missing' },
    scheduler: windowedFiniteBatchScheduler({
      windowMs: PATCH_BATCH_WINDOW_MS,
      maxBatchSize: COMMIT_PATCHES_BATCH_MAX,
    }),
  });

  const settle = (answer: WorktreeFilePatch): FilePatch => {
    if (answer.state === 'unavailable') {
      throw new PatchUnavailableError(answer.path, answer.cause);
    }

    if (answer.state === 'stale') {
      throw new StaleFileError(answer.path);
    }

    return answer;
  };

  return {
    repository,
    readKey,
    revisionOf,
    read: async (file, full) => {
      if (!full) {
        queued.add(file.path);

        return settle(await batcher.fetch(file.path));
      }

      const answer = await request([file.path], true);

      return settle(answer[0] ?? { path: file.path, state: 'missing' });
    },
    stop: (wanted, stopping) => {
      for (const path of [...queued].filter((candidate) => !wanted(candidate, false))) {
        stopping(path, false);
        queued.delete(path);
      }

      for (const { paths, full, controller } of [...sent]) {
        if (!paths.some((path) => wanted(path, full))) {
          paths.forEach((path) => stopping(path, full));
          controller.abort();
        }
      }
    },
  };
}
