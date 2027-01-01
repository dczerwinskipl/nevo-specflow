import {
  BranchUpdateError,
  GitCapabilityError,
  ProjectControlLockError,
  SpecificationError,
  WorkspaceRegistryError,
  type BranchUpdateErrorCode,
  type SpecificationErrorCode,
} from '@nevo/specflow-engine';

import { SessionError } from '../../sessions';

export type BranchUpdateHttpStatus = 400 | 404 | 409 | 422 | 503;

export function statusForBranchUpdateError(code: BranchUpdateErrorCode): BranchUpdateHttpStatus {
  switch (code) {
    case 'BRANCH_UPDATE_INVALID':
      return 400;
    case 'BRANCH_UPDATE_NOT_FOUND':
      return 404;
    case 'BRANCH_UPDATE_GIT_OFF':
    case 'BRANCH_UPDATE_UNAVAILABLE':
      return 422;
    case 'BRANCH_UPDATE_JOURNAL_CORRUPT':
      return 503;
    case 'BRANCH_UPDATE_BLOCKED':
    case 'BRANCH_UPDATE_STALE':
    case 'BRANCH_UPDATE_CONFIRMATION_REQUIRED':
    case 'BRANCH_UPDATE_CONTINUE_BLOCKED':
    case 'BRANCH_UPDATE_ABORT_BLOCKED':
    case 'BRANCH_UPDATE_STATE_INVALID':
    case 'BRANCH_UPDATE_RECOVERY_REQUIRED':
    case 'BRANCH_UPDATE_BUSY':
      return 409;
    default: {
      const exhaustive: never = code;

      return exhaustive;
    }
  }
}

/** The details a refusal body carries (the schema drops anything it does not name). */
const DETAIL_KEYS = [
  'reason',
  'blockers',
  'paths',
  'resolved',
  'holder',
  'stage',
  'stderr',
  'outside',
  'blockedBy',
  'executor',
  'blocker',
  'consequences',
  'facts',
  'preview',
  'startPoint',
] as const;

/** The others say that the files of the Specification or its checkout cannot be used. */
const SPECIFICATION_STATUS: Partial<Record<SpecificationErrorCode, BranchUpdateHttpStatus>> = {
  SPEC_NOT_FOUND: 404,
  SPEC_VALIDATION_ERROR: 400,
};

export interface BranchUpdateRefusal {
  readonly status: BranchUpdateHttpStatus;
  readonly body: Readonly<Record<string, unknown>> & { readonly code: string };
}

/**
 * A branch update refusal as an HTTP answer: the Engine's code, its message (what, why and what to
 * do) and the details that name it. A Session refusal of the resolver's Turn keeps its own code and
 * reason; a busy project lock is `BRANCH_UPDATE_BUSY`; an id of no Specification, or one that is not
 * an id, keeps the Specification's code. A checkout that is not the registered one, and Specification
 * files that are not valid, are `SPEC_SOURCE_UNAVAILABLE` like for the reads of the Specification, whose
 * page says what is wrong. Anything else is not a refusal.
 */
export function branchUpdateRefusal(error: unknown): BranchUpdateRefusal | undefined {
  if (error instanceof BranchUpdateError) {
    const details: Record<string, unknown> = {};
    for (const key of DETAIL_KEYS) {
      if (error.details[key] !== undefined) {
        details[key] = error.details[key];
      }
    }

    return {
      status: statusForBranchUpdateError(error.code),
      body: { error: error.code, code: error.code, message: error.message, ...details },
    };
  }

  if (error instanceof ProjectControlLockError && error.code === 'CONTROL_LOCK_BUSY') {
    return {
      status: 409,
      body: {
        error: 'BRANCH_UPDATE_BUSY',
        code: 'BRANCH_UPDATE_BUSY',
        message: 'Another SpecFlow operation holds the project: retry in a moment.',
        reason: 'project-busy',
      },
    };
  }

  if (error instanceof SpecificationError) {
    const status = SPECIFICATION_STATUS[error.code];
    if (status !== undefined) {
      return { status, body: { error: error.code, code: error.code, message: error.message } };
    }
  }

  if (error instanceof SpecificationError || error instanceof WorkspaceRegistryError) {
    // Its own message can name a path.
    return {
      status: 503,
      body: {
        error: 'SPEC_SOURCE_UNAVAILABLE',
        code: 'SPEC_SOURCE_UNAVAILABLE',
        message: 'The checkout or its Specification files cannot be used: check them, then retry.',
      },
    };
  }

  if (error instanceof SessionError) {
    const status = error.code === 'SESSION_INPUT_INVALID' ? 400 : 409;

    return {
      status,
      body: {
        error: error.code,
        code: error.code,
        message: error.message,
        ...(error.details?.reason !== undefined ? { reason: error.details.reason } : {}),
      },
    };
  }

  if (error instanceof GitCapabilityError) {
    return {
      status: 503,
      body: {
        error: error.code,
        code: error.code,
        message: 'Git could not complete the read or the step: check the checkout, then retry.',
      },
    };
  }

  return undefined;
}
