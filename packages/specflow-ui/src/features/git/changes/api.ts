import { isHttpClientError } from '@nevo/http-client';
import type {
  CommitChangedFile,
  CommitChanges,
  CommitPatches,
  CommitPatchesRequest,
  RangeChanges,
  RangePatches,
  WorktreeChangedFile,
  WorktreeChanges,
  WorktreeFilePatch,
  WorktreePatches,
  WorktreePatchesRequest,
} from '@nevo/specflow-contracts/documents';
import type { ConflictPatches, ConflictPatchesRequest } from '@nevo/specflow-contracts/specs';
import { isApiError, type ApiTransport } from '../../../api';
import type { ChangesSource, ConflictChangesSource } from './source';

/**
 * The changes of a commit of a Specification (`/api/specs/:specId/git/commits/:sha/…`), of a range
 * of its branch (`/api/specs/:specId/git/compare/:base/:head/…`) and of its uncommitted files
 * (`/api/specs/:specId/git/worktree/…`): the manifest (no content) and the patches of a batch of
 * files. A conflict (`/api/specs/:specId/branch/comparison/conflict-patches`) has only patches: the
 * branch comparison names its files. All only read.
 */
export interface CommitChangesApi {
  manifest(specId: string, sha: string, signal?: AbortSignal): Promise<CommitChanges>;
  patches(
    specId: string,
    sha: string,
    request: CommitPatchesRequest,
    signal?: AbortSignal,
  ): Promise<CommitPatches>;
  rangeManifest(
    specId: string,
    base: string,
    head: string,
    signal?: AbortSignal,
  ): Promise<RangeChanges>;
  rangePatches(
    specId: string,
    base: string,
    head: string,
    request: CommitPatchesRequest,
    signal?: AbortSignal,
  ): Promise<RangePatches>;
  worktreeManifest(specId: string, signal?: AbortSignal): Promise<WorktreeChanges>;
  worktreePatches(
    specId: string,
    request: WorktreePatchesRequest,
    signal?: AbortSignal,
  ): Promise<WorktreePatches>;
  conflictPatches(
    specId: string,
    request: ConflictPatchesRequest,
    signal?: AbortSignal,
  ): Promise<ConflictPatches>;
}

/** One file of a list, whatever its source. */
export type ChangedFile = CommitChangedFile &
  Pick<WorktreeChangedFile, 'content' | 'unmerged' | 'untracked'> & {
    /**
     * Its line counts say nothing to a reader: a conflict is not counted before it exists, and
     * afterwards both versions count as added. They are not shown; the patch is read regardless.
     */
    readonly uncounted?: true;
    /**
     * An uncommitted file the Runtime did not open (behind a linked folder, a name it cannot
     * decode): nothing is known of its change, so its zero lines say nothing either.
     */
    readonly unread?: true;
    /** The host's list has it, and the source does not change it: a merge left it as it was. */
    readonly unchanged?: true;
  };

/** What the viewer reads of a manifest, whatever its source. */
export interface ChangesManifest {
  readonly repository: string;
  readonly readKey: string;
  /** When the uncommitted files were read (ISO 8601); absent for every source that cannot change. */
  readonly readAt?: string;
  readonly totals: CommitChanges['totals'];
  readonly files: readonly ChangedFile[];
}

/** A file of which only the name is known. */
export const namedFile = (path: string): ChangedFile => ({
  path,
  status: 'M',
  additions: 0,
  deletions: 0,
  binary: false,
  object: 'file',
  kind: 'code',
});

/** The files the comparison found in conflict, as a manifest: nothing else is known before a patch. */
export function conflictManifest(source: ConflictChangesSource): ChangesManifest {
  return {
    repository: source.specId,
    readKey: 'conflict',
    totals: { files: source.paths.length, additions: 0, deletions: 0 },
    files: source.paths.map((path) => ({ ...namedFile(path), uncounted: true })),
  };
}

/**
 * The uncommitted files, with those marked that the Runtime did not open: they have no `content`. A
 * deleted file has none to open, a submodule's change is its commits, and a hidden file says so.
 */
function worktreeManifest(changes: WorktreeChanges): ChangesManifest {
  return {
    ...changes,
    files: changes.files.map((file) =>
      file.content === undefined &&
      !file.hidden &&
      file.status !== 'D' &&
      file.object !== 'submodule'
        ? { ...file, unread: true as const }
        : file,
    ),
  };
}

/** The whole manifest of the source, without its limit to some files ({@link filteredManifest}). */
export async function readSourceManifest(
  api: CommitChangesApi,
  source: ChangesSource,
  signal?: AbortSignal,
): Promise<ChangesManifest> {
  switch (source.kind) {
    case 'commit':
      return api.manifest(source.specId, source.sha, signal);
    case 'range':
      return api.rangeManifest(source.specId, source.base, source.head, signal);
    case 'worktree':
      return worktreeManifest(await api.worktreeManifest(source.specId, signal));
    case 'conflict':
      return conflictManifest(source);
  }
}

/** The manifest limited to `paths`, with the totals of what is left. */
export function filteredManifest(
  manifest: ChangesManifest,
  paths: readonly string[] | undefined,
): ChangesManifest {
  if (!paths) {
    return manifest;
  }

  const wanted = new Set(paths);
  const files = manifest.files.filter((file) => wanted.has(file.path));

  return {
    ...manifest,
    totals: {
      files: files.length,
      additions: files.reduce((sum, file) => sum + file.additions, 0),
      deletions: files.reduce((sum, file) => sum + file.deletions, 0),
    },
    files,
  };
}

/** The patches of a batch of the source's files, in the request's order. */
export async function readSourcePatches(
  api: CommitChangesApi,
  source: ChangesSource,
  request: WorktreePatchesRequest,
  signal?: AbortSignal,
): Promise<readonly WorktreeFilePatch[]> {
  switch (source.kind) {
    case 'commit':
      return (await api.patches(source.specId, source.sha, request, signal)).files;
    case 'range':
      return (await api.rangePatches(source.specId, source.base, source.head, request, signal))
        .files;
    case 'worktree':
      return (await api.worktreePatches(source.specId, request, signal)).files;
    case 'conflict': {
      const { head, tip } = source;
      const paths = request.files.map((file) => file.path);

      return (
        await api.conflictPatches(
          source.specId,
          { head, tip, paths, ...(request.full ? { full: true } : {}) },
          signal,
        )
      ).files;
    }
  }
}

export const commitChangesReadOperation = 'git.changes';

export function createRuntimeCommitChangesApi(transport: ApiTransport): CommitChangesApi {
  const commit = (specId: string, sha: string) =>
    `/api/specs/${encodeURIComponent(specId)}/git/commits/${encodeURIComponent(sha)}`;
  const range = (specId: string, base: string, head: string) =>
    `/api/specs/${encodeURIComponent(specId)}/git/compare/${encodeURIComponent(base)}/${encodeURIComponent(head)}`;

  return {
    manifest: (specId, sha, signal) =>
      transport.get(`${commit(specId, sha)}/changes`, {
        signal,
        operation: commitChangesReadOperation,
      }),
    // A POST that only reads: a batch of long paths does not fit a URL.
    patches: (specId, sha, request, signal) =>
      transport.post(`${commit(specId, sha)}/patches`, request, {
        signal,
        operation: `${commitChangesReadOperation}.patches`,
      }),
    rangeManifest: (specId, base, head, signal) =>
      transport.get(`${range(specId, base, head)}/changes`, {
        signal,
        operation: commitChangesReadOperation,
      }),
    rangePatches: (specId, base, head, request, signal) =>
      transport.post(`${range(specId, base, head)}/patches`, request, {
        signal,
        operation: `${commitChangesReadOperation}.patches`,
      }),
    worktreeManifest: (specId, signal) =>
      transport.get(`/api/specs/${encodeURIComponent(specId)}/git/worktree/changes`, {
        signal,
        operation: commitChangesReadOperation,
      }),
    worktreePatches: (specId, request, signal) =>
      transport.post(`/api/specs/${encodeURIComponent(specId)}/git/worktree/patches`, request, {
        signal,
        operation: `${commitChangesReadOperation}.patches`,
      }),
    conflictPatches: (specId, request, signal) =>
      transport.post(
        `/api/specs/${encodeURIComponent(specId)}/branch/comparison/conflict-patches`,
        request,
        { signal, operation: `${commitChangesReadOperation}.patches` },
      ),
  };
}

/**
 * Why the Runtime could not read the repository (`details.cause` of `SPEC_SOURCE_UNAVAILABLE`:
 * `git-off`, `checkout-unavailable`, `git-version-unsupported`, `git-timeout`, …), when it said so. An open vocabulary: a
 * caller shows one generic text for a cause it does not know.
 */
export function sourceUnavailableCause(error: unknown): string | undefined {
  if (
    !isApiError(error) ||
    error.code !== 'SPEC_SOURCE_UNAVAILABLE' ||
    !isHttpClientError(error.cause)
  ) {
    return undefined;
  }

  const data: unknown = error.cause.data;
  if (typeof data !== 'object' || data === null || !('details' in data)) {
    return undefined;
  }

  const details: unknown = data.details;
  if (typeof details !== 'object' || details === null || !('cause' in details)) {
    return undefined;
  }

  return typeof details.cause === 'string' ? details.cause : undefined;
}
