import { queryOptions, useQuery, type QueryKey } from '@tanstack/react-query';
import { useAppServices } from '../../../app/useAppServices';
import { isApiError } from '../../../api';
import { changedFilesKey, refOf } from '../read-model';
import { PatchUnavailableError, type PatchReader } from './loading/patchReader';
import { conflictManifest, readSourceManifest, type ChangedFile } from './api';
import { sourceKey, sourceRevision, type ChangesSource } from './source';

/**
 * Cache identities. One query client serves one Runtime (one project) and is cleared when the
 * signed-in identity changes, so a key needs no project. A patch is keyed by the repository the
 * manifest was read in, the manifest's `readKey`, the commit and the path: two Specifications of
 * one repository share a commit's patches, two repositories never do, and a patch read under other
 * local diff settings is never mixed with a manifest read under these.
 */
export const commitChangesKeys = {
  /** `revision`: what the source reads, without its limit to some files (`sourceRevision`). */
  manifest: changedFilesKey,
  /** Every patch of a repository read under one read key; the next part is `PatchReader.revisionOf`. */
  patches: (repository: string, readKey: string) =>
    ['git', 'changes', 'patch', repository, readKey] as const,
  patch: (repository: string, readKey: string, revision: string, path: string, full: boolean) =>
    [
      'git',
      'changes',
      'patch',
      repository,
      readKey,
      revision,
      path,
      full ? 'full' : 'batched',
    ] as const,
};

/** The `revision` of a patch's key. */
export const patchRevision = (key: QueryKey): string => String(key[5]);
/** The path in a patch's key. */
export const patchPath = (key: QueryKey): string => String(key[6]);

/** A failure the same read may not repeat: the server's (5xx), the network's, a file's Git read. */
function isServerFailure(error: unknown): boolean {
  if (error instanceof PatchUnavailableError) {
    return true;
  }

  if (!isApiError(error) || error.reason === 'not-in-runtime') {
    return false;
  }

  return (
    error.kind === 'network' ||
    error.kind === 'timeout' ||
    (error.status !== undefined && error.status >= 500)
  );
}

/**
 * Retry once on a server or network failure, never on a refusal (4xx): a commit's changes change
 * only with the repository's read key, whose refusal (`COMMIT_READ_STALE`) reads the manifest again
 * instead (`createPatchReader`). After that a file is read again only when the owner asks
 * (`FileHydration`).
 */
export function retryOnceOnServerFailure(failureCount: number, error: unknown): boolean {
  return failureCount < 1 && isServerFailure(error);
}

/** The cache identity of one file's patch, as `reader` reads it. */
export function patchKey(reader: PatchReader, path: string, full: boolean) {
  return commitChangesKeys.patch(
    reader.repository,
    reader.readKey,
    reader.revisionOf(path),
    path,
    full,
  );
}

/**
 * The manifest of a source: every changed file without content. A commit is immutable, but its
 * local diff settings (the `readKey`) are not, and a file the manifest calls binary or too large
 * never sends a patches request that could see them change (`COMMIT_READ_STALE`). So the manifest
 * is read again each time a viewer opens, the cached one shown meanwhile; its patches stay cached
 * under their `readKey` and are read again only when the key changed. The uncommitted files are read
 * again then too, and when the owner refreshes them. A conflict's files are the source's own.
 */
export function useChangesManifest(source: ChangesSource) {
  const { commitChangesApi } = useAppServices();

  return useQuery({
    queryKey: commitChangesKeys.manifest(
      refOf(source),
      source.kind === 'conflict' ? sourceKey(source) : sourceRevision(source),
    ),
    enabled: source.kind !== 'conflict',
    ...(source.kind === 'conflict' ? { initialData: () => conflictManifest(source) } : {}),
    // A range is read by its pinned commits, as a commit is: the same answer until the read key moves.
    queryFn: ({ signal }) => readSourceManifest(commitChangesApi, source, signal),
    staleTime: Infinity,
    refetchOnMount: 'always',
    retry: retryOnceOnServerFailure,
  });
}

const PATCH_GC_TIME_MS = 5 * 60_000;

/**
 * One file's patch, batched or full. Every reader of a file (its card, the background preload, an
 * explicit request) shares this query, so a file is read once however many ask.
 */
export function patchQueryOptions(reader: PatchReader, file: ChangedFile, full: boolean) {
  return queryOptions({
    queryKey: patchKey(reader, file.path, full),
    // Without the query's signal: the list mounts only the cards near the viewport, and a card that
    // scrolls away must not cancel its read (nor the other files' in the same request). The reads
    // of a list that is gone are stopped by its reader (`PatchReader.stop`).
    queryFn: () => reader.read(file, full),
    staleTime: Infinity,
    // The list keeps what it read while it is open (`HeldPatches`); 5 min after it closes a patch
    // goes, which bounds the memory ("life of the page" would keep every patch ever read).
    gcTime: PATCH_GC_TIME_MS,
    retry: retryOnceOnServerFailure,
  });
}
