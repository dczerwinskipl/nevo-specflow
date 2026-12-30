import {
  DocumentError,
  describeCloseRefusal,
  type CloseRefusal,
  type PublicCloseOperation,
  type PublicCloseStatus,
  type SpecFlowEngine,
} from '@nevo/specflow-engine';
import {
  CloseErrorSchema,
  type CloseError,
  type CloseResult,
  type NotIntegrated,
} from '@nevo/specflow-contracts/specs';
import {
  AuthenticationRequiredErrorResponseSchema,
  AuthorizationForbiddenErrorResponseSchema,
} from '@nevo/specflow-contracts/authorization';
import type { DocumentErrorCode } from '@nevo/specflow-contracts/documents';
import { RequestErrorResponseSchema } from '@nevo/specflow-contracts/runtime';
import type { FastifyBaseLogger, FastifyRequest } from 'fastify';
import { Type } from 'typebox';

import { statusForDocumentError } from '../../documents';
import { contractRef } from '../../../server/shared-contracts';
import { toWire } from '../../workflow/wire';
import type { ViewableSessions } from '../../sessions';
import type { Closings } from '../closing/closings';
import { obstacleOf, seesRepository } from '../closing/shown';
import { sessionTurnBlocker, viewableBlockers, WorkspaceBusyError } from './release-workspace';

export const errors = {
  400: Type.Union([contractRef(CloseErrorSchema), contractRef(RequestErrorResponseSchema)]),
  401: contractRef(AuthenticationRequiredErrorResponseSchema),
  403: contractRef(AuthorizationForbiddenErrorResponseSchema),
  404: contractRef(CloseErrorSchema),
  409: contractRef(CloseErrorSchema),
  422: contractRef(CloseErrorSchema),
  503: contractRef(CloseErrorSchema),
} as const;

type CloseErrorStatus = 400 | 404 | 409 | 422 | 503;
type CloseCode = Exclude<CloseRefusal['code'], DocumentErrorCode> | SharedCode;
/** Codes the documents layer and the Close both use. */
type SharedCode = 'BRANCH_PROTECTED' | 'COMMIT_BLOCKED' | 'COMMIT_FAILED' | 'GIT_POLICY_INVALID';

interface CloseReply {
  header(name: string, value: string): unknown;
  code(status: CloseErrorStatus): { send(body: CloseError): unknown };
}

export interface CloseAnswerOptions {
  readonly engine?: SpecFlowEngine;
  /** Limits the Sessions a refusal names; without it none is named. */
  readonly viewableSessions?: ViewableSessions;
}

/**
 * Runs a Close route with the Engine and answers a refusal of it as a {@link CloseError}. Any other
 * error is a defect for the Runtime error handler.
 */
export async function answerClose<Reply extends CloseReply>(
  { engine, viewableSessions }: CloseAnswerOptions,
  request: Pick<FastifyRequest, 'log' | 'authz'>,
  reply: Reply,
  body: (engine: SpecFlowEngine) => Promise<unknown>,
): Promise<Reply> {
  reply.header('Cache-Control', 'no-store');
  if (!engine) {
    reply.code(503).send({
      error: 'ENGINE_UNAVAILABLE',
      code: 'ENGINE_UNAVAILABLE',
      reason: 'unavailable',
      message: 'No project is open.',
    });

    return reply;
  }

  try {
    await body(engine);
  } catch (error) {
    const refusal = refusalOf(error, request.log);
    if (!refusal) {
      throw error;
    }

    const { blockers, notIntegrated, ...body } = refusal.body;
    reply.code(refusal.status).send({
      ...body,
      ...(blockers
        ? { blockers: await viewableBlockers(blockers, request, viewableSessions) }
        : {}),
      ...(notIntegrated
        ? {
            notIntegrated: shownNotIntegrated(
              notIntegrated,
              seesRepository(request.authz, engine.context.project.projectId),
            ),
          }
        : {}),
    });
  }

  return reply;
}

function shownNotIntegrated(
  { changeRequest, ...facts }: NotIntegrated,
  isRequestShown: boolean,
): NotIntegrated {
  return { ...facts, ...(changeRequest && isRequestShown ? { changeRequest } : {}) };
}

/** There is no Close with the operation ID of the request for its subject. */
export class CloseNotFoundError extends Error {}

function refusalOf(
  error: unknown,
  log: FastifyBaseLogger,
): { readonly status: CloseErrorStatus; readonly body: CloseError } | undefined {
  if (error instanceof WorkspaceBusyError) {
    const blocker = sessionTurnBlocker(error.sessionIds);

    return {
      status: 409,
      body: {
        error: 'CLOSE_BLOCKED',
        code: 'CLOSE_BLOCKED',
        reason: 'agent-working',
        message: blocker.message,
        blockers: [blocker],
      },
    };
  }

  if (error instanceof CloseNotFoundError) {
    return {
      status: 404,
      body: {
        error: 'CLOSE_NOT_FOUND',
        code: 'CLOSE_NOT_FOUND',
        reason: 'not-applicable',
        message: 'There is no Close with this operation ID.',
      },
    };
  }

  const refusal = describeCloseRefusal(error);
  if (!refusal) {
    return undefined;
  }

  const body = { error: refusal.code, ...publicRefusal(refusal, log) };

  return error instanceof DocumentError
    ? {
        // Every document error a Close meets is one of the statuses its routes declare.
        status: statusForDocumentError(error.code) as CloseErrorStatus,
        body: {
          ...body,
          ...(error.details ? { details: error.details } : {}),
        },
      }
    : { status: statusForCloseError(refusal.code as CloseCode), body };
}

/** The diagnostic text may hold a path of this machine: it goes to the log, never into an answer. */
function publicRefusal({ detail, ...refusal }: CloseRefusal, log: FastifyBaseLogger) {
  if (detail !== undefined) {
    log.warn({ code: refusal.code, detail }, 'A Close was refused');
  }

  // The blocker kinds are open in the Engine; the contract lists them.
  return toWire(refusal) as Omit<CloseError, 'error'>;
}

export interface CloseResultOptions {
  readonly closings?: Closings | undefined;
  /** The request sent another decision about the files of the worktree for a started Close. */
  readonly filesSent?: boolean;
}

export function closeResult(
  { refusal, closing, branchRequest, ...operation }: PublicCloseOperation,
  { log, authz }: Pick<FastifyRequest, 'log' | 'authz'>,
  { closings, filesSent = false }: CloseResultOptions = {},
): CloseResult {
  const refused = refusal && publicRefusal(refusal, log);
  const obstacle = closing && obstacleOf(closing);

  return {
    ...toWire(operation),
    ...(refused
      ? {
          refusal: {
            code: refused.code,
            reason: refused.reason,
            message: refused.message,
            ...(refused.repository ? { repository: refused.repository } : {}),
          },
        }
      : {}),
    ...(closing && closings ? { closing: closings.show(closing, authz) } : {}),
    ...(branchRequest && closings?.seesRepository(authz)
      ? { branchChangeRequest: branchRequest }
      : {}),
    ...(obstacle ? { obstacle } : {}),
    ...(closing && closing.step !== 'worktree' && filesSent ? { filesNotUsed: true as const } : {}),
  };
}

/**
 * The Specification is closed, although the local integration branch or the worktree may still be to
 * finish; or its Close was cancelled and is over.
 */
export function isSettled(status: PublicCloseStatus): boolean {
  return (
    status === 'completed' ||
    status === 'cleanup-pending' ||
    status === 'main-pending' ||
    status === 'cancelled'
  );
}

/** A new Engine code has to be added here. */
function statusForCloseError(code: CloseCode): 400 | 404 | 409 | 422 | 503 {
  switch (code) {
    case 'CLOSE_INVALID':
      return 400;
    case 'CLOSE_EXTERNAL_MERGE_UNSUPPORTED':
      return 400;
    case 'SPEC_VALIDATION_ERROR':
      return 400;
    case 'CLOSE_CONFLICT':
    case 'CLOSE_OPERATION_PENDING':
    case 'CLOSE_SECURED_WORK_CHANGED':
    case 'CLOSE_SET_ASIDE_WORK':
    case 'CLOSE_BLOCKED':
    case 'CLOSE_ALREADY_MERGING':
    case 'CLOSE_SHARED_WORKTREE':
    case 'CLOSE_EXTERNAL_MERGE_MISMATCH':
    case 'CLOSE_FILES_NEED_DECISION':
    case 'REGISTRY_CONFLICT':
    case 'SPEC_CONFLICT':
    case 'BRANCH_ALREADY_EXISTS':
    case 'BRANCH_ALREADY_CHECKED_OUT':
    case 'WORKTREE_PATH_CONFLICT':
    case 'COMMIT_BLOCKED':
      return 409;
    case 'CLOSE_PREFLIGHT':
    case 'GIT_DISABLED':
    case 'BRANCH_PROTECTED':
    case 'BASE_REF_NOT_FOUND':
    case 'GIT_BASE_CONFIG_MISSING':
      return 422;
    case 'SPEC_NOT_FOUND':
      return 404;
    case 'CLOSE_UNAVAILABLE':
    case 'CLOSE_SECURED_WORK_UNREADABLE':
    case 'CLOSE_SECURED_WORK_DELETION_FAILED':
    case 'CLOSE_RECOVERY_REQUIRED':
    case 'CLOSE_JOURNAL_CORRUPT':
    case 'PROJECT_HOME_NOT_FOUND':
    case 'PROJECT_HOME_AMBIGUOUS':
    case 'PROJECT_HOME_INVALID':
    case 'PROJECT_HOME_MISMATCH':
    case 'CONTROL_LOCK_BUSY':
    case 'CONTROL_LOCK_RECOVERY_REQUIRED':
    case 'CONTROL_LOCK_CORRUPT':
    case 'CONTROL_LOCK_OWNERSHIP_LOST':
    case 'CONTROL_LOCK_INVALID_HOME':
    case 'REGISTRY_NOT_FOUND':
    case 'REGISTRY_RECOVERY_REQUIRED':
    case 'REGISTRY_CORRUPT':
    case 'REGISTRY_UNSUPPORTED_VERSION':
    case 'REGISTRY_PROJECT_MISMATCH':
    case 'REGISTRY_WORKSPACE_UNAVAILABLE':
    case 'REGISTRY_WORKSPACE_MISMATCH':
    case 'GIT_POLICY_INVALID':
    case 'GIT_UNAVAILABLE':
    case 'NOT_GIT_REPOSITORY':
    case 'GIT_OPERATION_UNCERTAIN':
    case 'GIT_OPERATION_FAILED':
    case 'COMMIT_FAILED':
    case 'WORKTREE_MEMBERSHIP_MISMATCH':
    case 'SPEC_SOURCE_INVALID':
      return 503;
    default: {
      const exhaustive: never = code;

      return exhaustive;
    }
  }
}
