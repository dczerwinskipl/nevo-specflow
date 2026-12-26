import type { SessionErrorCode } from '@nevo/specflow-contracts/sessions';
import type { AgentOption } from '@nevo/specflow-contracts/workflow';

interface SessionErrorDetails {
  turnId?: string;
  reason?: string;
  field?: string;
  capability?: string;
  /** Why the agent cannot continue its attempt now (reason `agent-attempt-refused`). */
  agent?: Extract<AgentOption, { kind: 'unavailable' }>;
}

export class SessionError extends Error {
  readonly code: SessionErrorCode;
  readonly details?: SessionErrorDetails;
  constructor(
    code: SessionErrorCode,
    message: string,
    details?: SessionErrorDetails,
    /** The underlying failure, for the Runtime's log only (never sent to a client). */
    options?: { readonly cause?: unknown },
  ) {
    super(message, options);
    this.name = 'SessionError';
    this.code = code;
    this.details = details;
  }
  get statusCode(): number {
    if (['SESSION_NOT_FOUND', 'SESSION_RESOURCE_NOT_FOUND'].includes(this.code)) {
      return 404;
    }

    if (this.code === 'SESSION_PAYLOAD_TOO_LARGE') {
      return 413;
    }

    if (['CAPABILITY_UNSUPPORTED', 'MODEL_UNSUPPORTED'].includes(this.code)) {
      return 422;
    }

    if (
      [
        'SESSION_INPUT_INVALID',
        'SESSION_CURSOR_INVALID',
        'SESSION_LIST_SCOPE_REQUIRED',
        'INTERACTION_RESPONSE_INVALID',
      ].includes(this.code)
    ) {
      return 400;
    }

    if (
      [
        'TURN_CONFLICT',
        'SESSION_ARCHIVED',
        'SESSION_DELETE_BLOCKED',
        'IDEMPOTENCY_CONFLICT',
        'INTERACTION_EXPIRED',
        'SESSION_CURSOR_EXPIRED',
        'CONTENT_REVISION_UNAVAILABLE',
        'SESSION_RECOVERY_REQUIRED',
      ].includes(this.code)
    ) {
      return 409;
    }

    return 503;
  }
}
