import type { DocumentErrorCode, DocumentErrorDetails } from '@nevo/specflow-contracts/documents';
import {
  DocumentError,
  GitCapabilityError,
  ProjectControlLockError,
  ProjectHomeError,
  SpecificationError,
  WorkspaceRegistryError,
} from '@nevo/specflow-engine';

import { isReplacedRepository } from '../../../server/replaced-repository';

export type DocumentHttpStatus = 400 | 404 | 409 | 413 | 415 | 422 | 503;

/**
 * Explicit, exhaustive transport policy for the whole document error table of the reference page
 * (reads emit a subset today; the table is complete so a later route cannot forget a code).
 */
export function statusForDocumentError(code: DocumentErrorCode): DocumentHttpStatus {
  switch (code) {
    case 'DOCUMENT_PATH_INVALID':
    case 'DOCUMENT_TYPE_INVALID':
    case 'DOCUMENT_OPERATION_INVALID':
    case 'MANUAL_COMMIT_MESSAGE_INVALID':
      return 400;

    case 'DOCUMENT_NOT_FOUND':
    case 'DOCUMENT_FILE_MISSING':
    case 'DOCUMENT_OPERATION_NOT_FOUND':
    case 'COMMIT_NOT_FOUND':
      return 404;

    case 'DOCUMENT_REVISION_UNAVAILABLE':
    case 'DOCUMENT_REVISION_CONFLICT':
    case 'DOCUMENT_PATH_CONFLICT':
    case 'DOCUMENT_PROTECTED':
    case 'DOCUMENT_ALREADY_CLASSIFIED':
    case 'DOCUMENT_OPERATION_CONFLICT':
    case 'SPEC_MANIFEST_DIRTY':
    case 'SPEC_ARCHIVED':
    case 'SPEC_BUSY':
    case 'COMMIT_BLOCKED':
    case 'CATALOGUE_STALE':
    case 'DOCUMENT_COMMITS_PENDING':
    case 'DOCUMENT_OPERATION_STATE_INVALID':
    case 'DOCUMENT_UNCOMMITTED_LIMIT':
    case 'MANUAL_COMMIT_UNAVAILABLE':
    case 'MANUAL_COMMIT_CONFLICT':
    case 'MANUAL_COMMIT_STALE':
    case 'COMMIT_READ_STALE':
      return 409;

    case 'DOCUMENT_TOO_LARGE':
      return 413;

    case 'DOCUMENT_NOT_EDITABLE':
      return 415;

    case 'BRANCH_PROTECTED':
    case 'ARCHETYPE_UNKNOWN':
    case 'DEFINITIONS_MISSING':
    case 'MANUAL_COMMIT_SUBSET_INVALID':
      return 422;

    case 'SPEC_SOURCE_UNAVAILABLE':
    case 'DOCUMENT_RECOVERY_REQUIRED':
    case 'COMMIT_FAILED':
    case 'GIT_POLICY_INVALID':
    case 'CREATE_JOURNAL_UNSUPPORTED':
    case 'DOCUMENT_WRITE_FAILED':
    case 'MANUAL_COMMIT_RECOVERY_REQUIRED':
      return 503;
    default: {
      const exhaustive: never = code;

      return exhaustive;
    }
  }
}

export interface DocumentFailure {
  readonly status: DocumentHttpStatus;
  readonly body: {
    readonly error: DocumentErrorCode;
    readonly code: DocumentErrorCode;
    readonly details?: DocumentErrorDetails;
  };
}

function failure(code: DocumentErrorCode, details?: DocumentErrorDetails): DocumentFailure {
  return {
    status: statusForDocumentError(code),
    body: { error: code, code, ...(details ? { details } : {}) },
  };
}

/**
 * The HTTP failure for an error a document read can throw, or `undefined` for a defect (which the
 * Runtime error handler answers with a generic 500). Bodies carry the code only: never a message,
 * never a path.
 */
export function documentFailure(error: unknown): DocumentFailure | undefined {
  if (error instanceof DocumentError) {
    return failure(error.code, error.details);
  }

  // The Engine turns an unknown or malformed id into DOCUMENT_NOT_FOUND itself, but a manifest that
  // fails to parse reaches here as SPEC_SOURCE_INVALID, so this branch is live (and tested).
  if (error instanceof SpecificationError) {
    return error.code === 'SPEC_NOT_FOUND'
      ? failure('DOCUMENT_NOT_FOUND')
      : failure('SPEC_SOURCE_UNAVAILABLE');
  }

  if (isReplacedRepository(error)) {
    return undefined;
  }

  // The canonical source (registry, Project Home, control lock, Git configuration) cannot be used.
  if (
    error instanceof WorkspaceRegistryError ||
    error instanceof ProjectHomeError ||
    error instanceof ProjectControlLockError ||
    error instanceof GitCapabilityError
  ) {
    return failure('SPEC_SOURCE_UNAVAILABLE');
  }

  return undefined;
}
