import {
  COMMIT_PATCHES_BATCH_MAX,
  type CommitPatchesRequest,
} from '@nevo/specflow-contracts/documents';

import { DocumentError } from '../../../specs/document-rules/errors';

const COMMIT_SHA = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/u;
const PATH_MAX = 4096;
const READ_KEY = /^[0-9a-f]{32}$/u;

function refuse(message: string): never {
  throw new DocumentError('DOCUMENT_OPERATION_INVALID', message);
}

/** A full lowercase commit id (40 or 64 hex characters); a ref name or a short id is refused. */
export function assertCommitSha(sha: string): void {
  if (!COMMIT_SHA.test(sha)) {
    refuse('A commit is named by its full id.');
  }
}

function isPath(value: unknown): value is string {
  return (
    typeof value === 'string' && value !== '' && value.length <= PATH_MAX && !value.includes('\0')
  );
}

/**
 * A patches request: 1 to 15 files with unique paths, each a non-empty path (and `previousPath`),
 * `full` only with exactly one file, and the manifest's `readKey`.
 */
export function assertPatchesRequest(request: CommitPatchesRequest): void {
  if (typeof request.readKey !== 'string' || !READ_KEY.test(request.readKey)) {
    refuse('A patches request carries the read key of its manifest.');
  }

  const files = request.files;
  if (!Array.isArray(files) || files.length === 0 || files.length > COMMIT_PATCHES_BATCH_MAX) {
    refuse(`A patches request names 1 to ${COMMIT_PATCHES_BATCH_MAX} files.`);
  }

  const seen = new Set<string>();
  for (const file of files) {
    if (
      !isPath(file.path) ||
      (file.previousPath !== undefined && !isPath(file.previousPath)) ||
      seen.has(file.path)
    ) {
      refuse('A patches request names each file once by its path.');
    }

    seen.add(file.path);
  }

  if (request.full !== undefined && (request.full !== true || files.length !== 1)) {
    refuse('A full patch is read for exactly one file.');
  }
}
