import { isHttpClientError } from '@nevo/http-client';
import type {
  CommitChanges,
  CommitFilePatch,
  CommitPatches,
  CommitPatchesRequest,
  RangeChanges,
  RangePatches,
} from '@nevo/specflow-contracts/documents';
import { isApiError, type ApiTransport } from '../../../api';
import type { ChangesSource } from './source';

/**
 * The changes of a commit of a Specification (`/api/specs/:specId/git/commits/:sha/…`) and of a
 * range of its branch (`/api/specs/:specId/git/compare/:base/:head/…`): the manifest (no content)
 * and the patches of a batch of files. All only read.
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
}

/** What the viewer reads of a manifest, a commit's or a range's. */
export type ChangesManifest = CommitChanges | RangeChanges;

/** The manifest of the source: its commit's, or its range's. */
export function readSourceManifest(
  api: CommitChangesApi,
  source: ChangesSource,
  signal?: AbortSignal,
): Promise<ChangesManifest> {
  return source.kind === 'commit'
    ? api.manifest(source.specId, source.sha, signal)
    : api.rangeManifest(source.specId, source.base, source.head, signal);
}

/** The patches of a batch of the source's files, in the request's order. */
export async function readSourcePatches(
  api: CommitChangesApi,
  source: ChangesSource,
  request: CommitPatchesRequest,
  signal?: AbortSignal,
): Promise<readonly CommitFilePatch[]> {
  return (
    source.kind === 'commit'
      ? await api.patches(source.specId, source.sha, request, signal)
      : await api.rangePatches(source.specId, source.base, source.head, request, signal)
  ).files;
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
