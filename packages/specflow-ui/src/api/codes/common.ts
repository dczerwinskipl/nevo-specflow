import type { ApiErrorKind, ApiErrorReason, MutationOutcome } from '../ApiError';

/** What a server error code means to the product; anything not listed is classified by status. */
export interface ErrorCodeRule {
  readonly kind: ApiErrorKind;
  readonly outcome?: MutationOutcome;
  /**
   * The `details.reason`s with which this code is a refusal before anything was written, whatever
   * its status: the outcome is `not-applied`. Any other answer with the code follows `outcome`.
   */
  readonly refusedReasons?: readonly string[];
  readonly retryable?: boolean;
  readonly reason?: ApiErrorReason;
}

export type ErrorCodeTable = Readonly<Record<string, ErrorCodeRule>>;

/**
 * Codes every Runtime route can answer. Lower-case snake codes are the `{ error }` bodies of
 * authorization, read features and login; the `FST_*` codes are Fastify's own.
 */
export const commonErrorCodes: ErrorCodeTable = {
  authentication_required: { kind: 'unauthenticated', outcome: 'not-applied' },
  invalid_credentials: { kind: 'unauthenticated', outcome: 'not-applied' },
  forbidden: { kind: 'forbidden', outcome: 'not-applied' },
  rate_limited: { kind: 'rate-limited', outcome: 'not-applied', retryable: true },
  service_unavailable: { kind: 'unavailable', retryable: true },
  // The Runtime could not read its source now (a busy control lock, with `Retry-After`, or a file
  // it cannot read): transient, never "not supported".
  specification_source_unavailable: { kind: 'unavailable', retryable: true },
  // The project lock is held by a process nothing proves stopped: only an operator's recovery helps.
  CONTROL_LOCK_RECOVERY_REQUIRED: { kind: 'unavailable', retryable: false },
  // The Git repository of the project was replaced: SpecFlow uses it again only after a restart.
  PROJECT_HOME_MISMATCH: { kind: 'unavailable', retryable: false },
  specification_not_found: { kind: 'not-found', outcome: 'not-applied' },
  specification_task_not_found: { kind: 'not-found', outcome: 'not-applied' },
  task_snapshot_expired: { kind: 'conflict', outcome: 'not-applied' },
  // Document reads answer `{ error, code }` with the documents layer codes.
  DOCUMENT_NOT_FOUND: { kind: 'not-found', outcome: 'not-applied' },
  DOCUMENT_FILE_MISSING: { kind: 'not-found', outcome: 'not-applied' },
  DOCUMENT_REVISION_UNAVAILABLE: { kind: 'conflict', outcome: 'not-applied' },
  FST_ERR_VALIDATION: { kind: 'validation', outcome: 'not-applied' },
  FST_ERR_CTP_INVALID_JSON_BODY: { kind: 'protocol' },
  FST_ERR_CTP_EMPTY_JSON_BODY: { kind: 'protocol' },
  FST_ERR_CTP_BODY_TOO_LARGE: { kind: 'protocol', outcome: 'not-applied' },
  FST_ERR_CTP_INVALID_MEDIA_TYPE: { kind: 'protocol', outcome: 'not-applied' },
  FST_ERR_BAD_URL: { kind: 'protocol', outcome: 'not-applied' },
};
