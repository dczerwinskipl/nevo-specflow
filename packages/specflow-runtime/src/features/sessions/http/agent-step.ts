import type { FastifyRequest } from 'fastify';
import {
  SessionLimits,
  type AgentStepOrigin,
  type CheckoutWriteLock,
  type SessionInfo,
  type SessionStepAttempt,
} from '@nevo/specflow-contracts/sessions';
import { SpecCapabilities } from '@nevo/specflow-contracts/specs';

import { specScope } from '../../specs';
import type { SessionScopeIdentity } from '../scope';

/**
 * The agent step attempt each agent step execution Session of a Specification was made for, by
 * Session id (the agent-execution feature reads it from the committed attempt records).
 */
export type AgentStepOrigins = (specId: string) => Promise<ReadonlyMap<string, AgentStepOrigin>>;

/** The `agentStep` of one Session read, bound to the request's caller. */
export type AgentStepOf = (
  request: FastifyRequest,
  identity: SessionScopeIdentity,
) => Promise<AgentStepOrigin | undefined>;

/**
 * The agent step attempts that worked in one Session of a Specification, oldest first, each with
 * the Turn that finished it (the agent-execution feature derives them from the attempt records).
 */
export type SessionStepAttempts = (
  specId: string,
  sessionId: string,
) => Promise<readonly SessionStepAttempt[]>;

/** The `stepAttempts` of one Session read, bound to the request's caller. */
export type StepAttemptsOf = (
  request: FastifyRequest,
  identity: SessionScopeIdentity,
) => Promise<SessionStepAttempt[] | undefined>;

/** The Specification of a Session, when the caller may view it (its step titles are its own). */
function viewableSpecification(
  request: FastifyRequest,
  identity: SessionScopeIdentity,
): string | undefined {
  const specId = identity.specId;

  return specId !== undefined &&
    request.authz.can({
      resource: SpecCapabilities,
      capability: SpecCapabilities.capabilities.View,
      scope: specScope(identity.projectId, specId),
    })
    ? specId
    : undefined;
}

/**
 * Puts the Session's agent attempt on its read. One that waits for the owner's answer to the change of its
 * Task (ADR 0026 D24) makes the Session require attention, as a question of its Turn does. Whether this caller answers the change of its Task the
 * agent asks for (`capabilities.taskChange`) is a right on the Specification, never on the Session.
 * A message in the Session of an open attempt is the attempt's: while the checkout is locked it is
 * never answered by a read-only Turn.
 */
export function withAgentAttempt(
  read: {
    readonly session: SessionInfo;
    checkoutWriteLock?: CheckoutWriteLock | undefined;
  },
  attempt: SessionInfo['agentAttempt'],
  request: FastifyRequest,
  { projectId, specId }: SessionScopeIdentity,
): void {
  if (!attempt) {
    return;
  }

  const { session, checkoutWriteLock } = read;
  session.agentAttempt = attempt;
  if (attempt.open && checkoutWriteLock) {
    read.checkoutWriteLock = { ...checkoutWriteLock, readOnlyFallback: false };
  }

  if (
    attempt.taskChanges?.some((change) => change.state === 'open') &&
    (session.readiness === 'ready' || session.readiness === 'busy')
  ) {
    session.readiness = 'requiresAttention';
  }

  if (attempt.taskChanges && specId !== undefined) {
    session.capabilities.taskChange = request.authz.can({
      resource: SpecCapabilities,
      capability: SpecCapabilities.capabilities.Manage,
      scope: specScope(projectId, specId),
    });
  }
}

/**
 * The `agentStep` of a Session for its reader: only a Session of a Specification, only to a caller
 * who may view that Specification (the step and Task titles are the Specification's). It is
 * presentational: an origin that cannot be read is left out, never a failed read.
 */
export function agentStepReader(origins: AgentStepOrigins | undefined): AgentStepOf {
  return async (request, identity) => {
    const specId = viewableSpecification(request, identity);
    if (!origins || specId === undefined) {
      return undefined;
    }

    try {
      return (await origins(specId)).get(identity.sessionId);
    } catch {
      return undefined;
    }
  };
}

/**
 * The `stepAttempts` of a Session for its reader, to the same callers as `agentStep` (only a
 * Session that has one): presentational, left out when they cannot be read.
 */
export function stepAttemptsReader(attempts: SessionStepAttempts | undefined): StepAttemptsOf {
  return async (request, identity) => {
    const specId = viewableSpecification(request, identity);
    if (!attempts || specId === undefined) {
      return undefined;
    }

    try {
      const found = await attempts(specId, identity.sessionId);

      return found.length > 0 ? found.slice(-SessionLimits.stepAttempts) : undefined;
    } catch {
      return undefined;
    }
  };
}
