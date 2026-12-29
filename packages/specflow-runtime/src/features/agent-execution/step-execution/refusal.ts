import type { AgentOption } from '@nevo/specflow-contracts/workflow';
import { GIT_OPERATION_IN_PROGRESS, WorkflowError } from '@nevo/specflow-engine';

import { SessionError } from '../../sessions';
import {
  AgentUnavailableError,
  WorkflowUnavailableError,
  workflowFailure,
  type WorkflowFailure,
} from '../../workflow';

/** What a Session refusal on the way to the Turn means for the agent, by its code. */
const SESSION_REASONS: Partial<
  Record<string, Extract<AgentOption, { kind: 'unavailable' }>['reason']>
> = {
  PROVIDER_UNAVAILABLE: 'provider-not-ready',
  PROVIDER_AUTH_REQUIRED: 'provider-not-ready',
  PROVIDER_CATALOGUE_UNAVAILABLE: 'provider-not-ready',
  CAPABILITY_UNSUPPORTED: 'provider-not-ready',
  MODEL_UNSUPPORTED: 'provider-not-ready',
  SESSION_DISABLED: 'provider-not-ready',
  TURN_CONFLICT: 'checkout-busy',
  SESSION_NOT_FOUND: 'session-unavailable',
  SESSION_ARCHIVED: 'session-unavailable',
};

const CONFLICT_REASONS = ['agent-limit', GIT_OPERATION_IN_PROGRESS] as const;

/**
 * A Session refusal on the way to the Turn, in the workflow vocabulary: the agent unavailable for a
 * reason the owner can act on (said in the Session's words), the request invalid, or the Session
 * store unavailable for now (503).
 */
export function stepExecutionRefusal(error: unknown): WorkflowFailure | undefined {
  if (error instanceof SessionError) {
    // Turn conflicts of a reason of their own: the project's limit of agents, a Git operation.
    const conflict = CONFLICT_REASONS.find((known) => known === error.details?.reason);
    const reason =
      error.code === 'TURN_CONFLICT' && conflict !== undefined
        ? conflict
        : SESSION_REASONS[error.code];
    if (reason !== undefined) {
      return workflowFailure(
        new AgentUnavailableError(
          {
            kind: 'unavailable',
            reason,
            detail: error.message,
            ...(error.code === 'SESSION_DISABLED' ? { cause: 'sessions-disabled' as const } : {}),
          },
          error.message,
        ),
      );
    }

    return workflowFailure(
      error.code === 'SESSION_INPUT_INVALID' || error.code === 'IDEMPOTENCY_CONFLICT'
        ? new WorkflowError('WORKFLOW_INPUT_INVALID', error.message)
        : new WorkflowUnavailableError(),
    );
  }

  return workflowFailure(error);
}

/**
 * A refused start as Create's first-step result keeps it: its stable code, its reason in words and,
 * when the refusal is about the agent or the checkout, the agent option that explains it (an attribution of
 * uncommitted changes or an unfinished Git operation becomes the same option Run with agent shows for it).
 */
export function firstStepRefusal(
  error: unknown,
): { readonly code: string; readonly agent?: AgentOption; readonly detail?: string } | undefined {
  const failure = stepExecutionRefusal(error);
  if (!failure) {
    return undefined;
  }

  const { code, message, details } = failure.body as {
    readonly code: string;
    readonly message?: string;
    readonly details?: {
      readonly agent?: AgentOption;
      readonly attribution?: { readonly paths: readonly string[]; readonly count: number };
      readonly gitOperation?: Extract<AgentOption, { kind: 'unavailable' }>['gitOperation'];
    };
  };
  const agent = details?.agent;
  const attribution = details?.attribution;
  const reason =
    code === 'WORKFLOW_DIRTY_BASELINE'
      ? ('dirty-baseline' as const)
      : code === 'WORKFLOW_OWNER_WORK_UNCOMMITTED'
        ? ('owner-work-uncommitted' as const)
        : code === 'WORKFLOW_OWNER_STATE_UNCOMMITTED'
          ? ('owner-state-uncommitted' as const)
          : undefined;
  // The reason in words: what precisely blocks the agent, else the refusal's own message.
  const agentDetail = agent?.kind === 'unavailable' ? agent.detail : undefined;
  const detail = agentDetail ?? (message?.trim() ? message : undefined);
  const said = detail !== undefined ? { detail } : {};
  if (agent) {
    return { code, agent, ...said };
  }

  if (details?.gitOperation) {
    return {
      code,
      agent: {
        kind: 'unavailable',
        reason: GIT_OPERATION_IN_PROGRESS,
        gitOperation: details.gitOperation,
      },
      ...said,
    };
  }

  if (reason && attribution) {
    return {
      code,
      agent: {
        kind: 'unavailable',
        reason,
        paths: [...attribution.paths],
        count: attribution.count,
      },
      ...said,
    };
  }

  return { code, ...said };
}

/**
 * An owner message the attempt cannot take now (its Continue refused: a changed baseline, a provider
 * that is not ready, a busy project, a record that does not read), as a definite refusal of the Session's own shape with the
 * workflow's reason, so the owner keeps the draft and learns why. Nothing was sent. `undefined` for
 * any other failure.
 */
export function attemptMessageRefusal(error: unknown): SessionError | undefined {
  const refusal = error instanceof SessionError ? undefined : workflowFailure(error);
  if (!refusal || (refusal.status >= 500 && refusal.body.code !== 'WORKFLOW_STATE_CORRUPT')) {
    return undefined;
  }

  const { code, message, details } = refusal.body;
  const agent = details?.agent;

  return new SessionError('TURN_CONFLICT', message, {
    reason: code === 'WORKFLOW_ATTEMPT_MISMATCH' ? 'agent-attempt-closed' : 'agent-attempt-refused',
    ...(agent?.kind === 'unavailable' ? { agent } : {}),
  });
}
