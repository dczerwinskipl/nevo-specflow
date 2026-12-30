import { queryOptions, useQuery } from '@tanstack/react-query';
import type { CommitChangedFile } from '@nevo/specflow-contracts/documents';
import { useAppServices } from '../../../app/useAppServices';
import { isApiError } from '../../../api';
import { PatchUnavailableError, type PatchReader } from './loading/patchReader';
import { readSourceManifest } from './api';
import { sourceRevision, type ChangesSource } from './source';

/**
 * Cache identities. One query client serves one Runtime (one project) and is cleared when the
 * signed-in identity changes, so a key needs no project. A patch is keyed by the repository the
 * manifest was read in, the manifest's `readKey`, the commit and the path: two Specifications of
 * one repository share a commit's patches, two repositories never do, and a patch read under other
 * local diff settings is never mixed with a manifest read under these.
 */
export const commitChangesKeys = {
  /** `revision`: the commit's sha, or a range's `<base>..<head>` (`sourceRevision`). */
  manifest: (specId: string, revision: string) =>
    ['git', 'changes', 'manifest', specId, revision] as const,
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
 * instead (`createPatchReader`). After that, only the owner's Retry reads again.
 */
export function retryOnceOnServerFailure(failureCount: number, error: unknown): boolean {
  return failureCount < 1 && isServerFailure(error);
}

/**
 * The manifest of a commit: every changed file without content. A commit is immutable, but its
 * local diff settings (the `readKey`) are not, and a file the manifest calls binary or too large
 * never sends a patches request that could see them change (`COMMIT_READ_STALE`). So the manifest
 * is read again each time a viewer opens, the cached one shown meanwhile; its patches stay cached
 * under their `readKey` and are read again only when the key changed.
 */
export function useCommitManifest(source: ChangesSource) {
  const { commitChangesApi } = useAppServices();

  return useQuery({
    queryKey: commitChangesKeys.manifest(source.specId, sourceRevision(source)),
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
export function patchQueryOptions(reader: PatchReader, file: CommitChangedFile, full: boolean) {
  return queryOptions({
    queryKey: commitChangesKeys.patch(
      reader.repository,
      reader.readKey,
      reader.revision,
      file.path,
      full,
    ),
    // Without the query's signal: the list mounts only the cards near the viewport, and a card that
    // scrolls away must not cancel its read (nor the other files' in the same request). The reads
    // of a list that is gone are stopped by its reader (`PatchReader.stop`).
    queryFn: () => reader.read(file, full),
    staleTime: Infinity,
    // Kept while its card is mounted; 5 min after the viewer closes it goes, which bounds the
    // memory of a large commit ("life of the page" would keep every patch ever read).
    gcTime: PATCH_GC_TIME_MS,
    retry: retryOnceOnServerFailure,
  });
}
