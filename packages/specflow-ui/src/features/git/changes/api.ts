import { isHttpClientError } from '@nevo/http-client';
import type {
  CommitChanges,
  CommitPatches,
  CommitPatchesRequest,
} from '@nevo/specflow-contracts/documents';
import { isApiError, type ApiTransport } from '../../../api';

/**
 * The changes of an agent attempt commit of a Specification: its manifest (no content) and the
 * patches of a batch of its files (`/api/specs/:specId/git/commits/:sha/…`). Both only read.
 */
export interface CommitChangesApi {
  manifest(specId: string, sha: string, signal?: AbortSignal): Promise<CommitChanges>;
  patches(
    specId: string,
    sha: string,
    request: CommitPatchesRequest,
    signal?: AbortSignal,
  ): Promise<CommitPatches>;
}

export const commitChangesReadOperation = 'git.changes';

export function createRuntimeCommitChangesApi(transport: ApiTransport): CommitChangesApi {
  const commit = (specId: string, sha: string) =>
    `/api/specs/${encodeURIComponent(specId)}/git/commits/${encodeURIComponent(sha)}`;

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
