import { SessionCapabilities } from '@nevo/specflow-contracts/sessions';
import { SpecCapabilities } from '@nevo/specflow-contracts/specs';
import type { FirstStepNotStarted } from '@nevo/specflow-contracts/workflow';
import type { AgentAttemptJournal, CheckoutHold, WorkflowSubject } from '@nevo/specflow-engine';

import type { RequestAuthorization } from '../../auth';
import { canViewLimits, sessionScope, type SessionReferenceOwner } from '../../sessions';
import { specScope } from '../../specs';
import type { AgentRuntimeFacts } from './availability';

export interface CheckoutHoldVisibility {
  readonly authz?: RequestAuthorization;
  readonly projectId?: string;
  readonly sessionOwners?: SessionReferenceOwner;
}

/**
 * Whether `authz` may see who holds the checkout (#257): `session.view` on a Session's own Turn,
 * `spec.view` on another Specification's agent attempt. Fails closed when `authz` is absent.
 */
export async function canViewCheckoutHold(
  hold: CheckoutHold,
  visibility: CheckoutHoldVisibility = {},
): Promise<boolean> {
  if (!('subject' in hold)) {
    return true;
  }

  const { authz } = visibility;
  if (!authz) {
    return false;
  }

  if (hold.sessionTurn === true) {
    const owner = (await visibility.sessionOwners?.resolveMany([hold.sessionId]))?.get(
      hold.sessionId,
    );
    if (owner?.sessionId !== hold.sessionId) {
      return false;
    }

    return authz.can({
      resource: SessionCapabilities,
      capability: SessionCapabilities.capabilities.View,
      scope: sessionScope(owner, SessionCapabilities.capabilities.View),
    });
  }

  return authz.can({
    resource: SpecCapabilities,
    capability: SpecCapabilities.capabilities.View,
    scope: specScope(visibility.projectId, hold.subject.specId),
  });
}

/** Redact `hold` to `{ kind, redacted: true }` when the caller lacks view rights on its holder. */
export async function redactCheckoutHold(
  hold: CheckoutHold,
  visibility: CheckoutHoldVisibility = {},
): Promise<CheckoutHold> {
  if (!('subject' in hold)) {
    return hold;
  }

  return (await canViewCheckoutHold(hold, visibility)) ? hold : { kind: hold.kind, redacted: true };
}

/**
 * Redact `busy` when its holder is hidden from `authz`: removes `holder` identifying fields and
 * replaces `detail` with the generic un-named message so the title is never leaked in 409/check.
 */
export async function redactBusyWriter(
  busy: AgentRuntimeFacts['busy'],
  visibility: CheckoutHoldVisibility = {},
): Promise<AgentRuntimeFacts['busy']> {
  if (!busy?.holder || !('subject' in busy.holder)) {
    return busy;
  }

  if (await canViewCheckoutHold(busy.holder, visibility)) {
    return busy;
  }

  const unknown = busy.holder.kind === 'agent-outcome-unknown';

  return {
    detail: unknown
      ? 'SpecFlow cannot tell whether an agent is still running; nothing can be saved in this checkout until that is known.'
      : "An agent is working in this checkout; wait until it stops. Agents in other Specifications' worktrees do not block this one.",
    holder: { kind: busy.holder.kind, redacted: true },
  };
}

/**
 * A stored refusal without anything that tells a provider's limit: a stop on one is an agent that was
 * unavailable, in neutral words.
 */
function withoutLimits(result: FirstStepNotStarted): FirstStepNotStarted {
  if (result.agent?.kind !== 'unavailable') {
    return result;
  }

  // The Sessions and the default name providers their limit holds back too.
  const {
    stoppedProviders: _stopped,
    recommendation: _recommendation,
    session: _session,
    ...agent
  } = result.agent;
  if (agent.cause !== 'provider-limit') {
    return { ...result, agent };
  }

  return {
    ...result,
    agent: {
      kind: 'unavailable',
      reason: 'provider-not-ready',
      cause: 'agent-unavailable',
      ...(agent.launch ? { launch: agent.launch } : {}),
    },
    detail: 'The agent was unavailable.',
  };
}

/**
 * Redact a stored `FirstStepNotStarted` refusal: the providers' limits when the caller may not see
 * them, and its `checkout-busy` holder when they lack view rights on it (#257), replacing both
 * `agent.holder`/`agent.detail` and top-level `detail`. Without `specId` or `authz`: both.
 */
export async function redactFirstStepNotStarted(
  stored: FirstStepNotStarted,
  visibility: CheckoutHoldVisibility & { readonly specId?: string } = {},
): Promise<FirstStepNotStarted> {
  const { authz, projectId, specId } = visibility;
  const result =
    specId !== undefined && canViewLimits(authz, projectId, specId)
      ? stored
      : withoutLimits(stored);
  if (
    result.agent?.kind !== 'unavailable' ||
    result.agent.reason !== 'checkout-busy' ||
    !result.agent.holder
  ) {
    return result;
  }

  const busy = await redactBusyWriter(
    { detail: result.agent.detail ?? result.detail ?? '', holder: result.agent.holder },
    visibility,
  );
  if (!busy?.holder || 'subject' in busy.holder) {
    return result;
  }

  return {
    ...result,
    agent: {
      ...result.agent,
      detail: busy.detail,
      holder: busy.holder,
    },
    detail: busy.detail,
  };
}

/** An execution claim as the hold reads it: its phase and the intent's owner and attempt. */
export interface HoldingClaim {
  readonly phase: 'admitted' | 'dispatched' | 'unknown' | 'settled';
  readonly intent: { readonly ownerId: string; readonly attempt?: { readonly attemptId: string } };
}

/** What the Sessions tell about the Turn of a claim; `actor` is this Runtime. */
export interface ClaimedSessions {
  turnEnding(sessionId: string, turnId: string): Promise<{ readonly session: boolean } | undefined>;
  snapshot(
    sessionId: string,
    actor: string,
  ): Promise<{ readonly activeTurn?: { readonly state: string } }>;
}

export const RUNTIME_ACTOR = 'runtime-agent-execution';

/** What a Session says of its Turn; `undefined`: nothing about its outcome. */
async function sessionTurnOf(
  sessions: ClaimedSessions,
  sessionId: string,
): Promise<'no-session' | 'unknown' | undefined> {
  const recorded = await sessions.turnEnding(sessionId, '');
  if (!recorded?.session) {
    return recorded && 'no-session';
  }

  const { activeTurn } = await sessions.snapshot(sessionId, RUNTIME_ACTOR);

  return activeTurn?.state === 'unknown' ? 'unknown' : undefined;
}

/**
 * The unsettled claims, `unknown` also where only the Session tells that nobody knows the outcome: its
 * Turn is unknown (a Runtime that stopped leaves the claim as it was), or an attempt without a journal
 * has no Session either. With its journal such an attempt is one whose Session is still being made. The
 * one place that decides it: the state of an attempt without a journal and every hold of a checkout go by
 * these claims. A Session that cannot be read now tells nothing, least of all that it is gone: the claim
 * keeps its phase, so one failed read never breaks the pages of the whole checkout.
 */
export async function withKnownOutcome<T extends HoldingClaim>(
  claims: readonly T[],
  journal: (attemptId: string) => Promise<AgentAttemptJournal | undefined>,
  sessions: ClaimedSessions | undefined,
): Promise<T[]> {
  const isUnknown = async ({ intent: { ownerId, attempt } }: T): Promise<boolean> => {
    if (!sessions) {
      return false;
    }

    const turn = await sessionTurnOf(sessions, ownerId).catch(() => undefined);

    return turn === 'no-session'
      ? attempt !== undefined && (await journal(attempt.attemptId)) === undefined
      : turn === 'unknown';
  };

  return Promise.all(
    claims.map(async (claim) =>
      claim.phase !== 'settled' && claim.phase !== 'unknown' && (await isUnknown(claim))
        ? { ...claim, phase: 'unknown' as const }
        : claim,
    ),
  );
}

/**
 * The agent holding a checkout, from that checkout's claims: the first unsettled claim of an agent attempt's Turn whose subject
 * is known, the ones SpecFlow cannot tell the outcome of (`unknown`) first. The attempt's journal tells
 * the subject; without one (removed by hand) the runs of the Specification read do (`recorded`), since
 * its agent holds the checkout just the same. Git-free.
 *
 * A Turn without an attempt (a Session's own Turn, #328 S2) holds the checkout just the same: the
 * write admission refuses every foreign claim. With `turnSubject` (the Specification the checkout is
 * read for) such a claim is named too, by its Session (`sessionTurn`), and so is an attempt's whose
 * subject nothing here tells. The claim does not say which Specification it works on, so `subject` is
 * the one read and clients do not name it as the work.
 * Attempt Turns are named first.
 */
export async function checkoutHoldOf(
  claims: readonly HoldingClaim[],
  sources: {
    journal(attemptId: string): Promise<AgentAttemptJournal | undefined>;
    /** The subject whose run has this attempt, asked when it has no journal. */
    recorded?(attemptId: string): Promise<WorkflowSubject | undefined>;
    title(subject: WorkflowSubject): Promise<string>;
    /** The Specification a Turn without an attempt is named by; absent: such claims name nothing. */
    turnSubject?: Extract<WorkflowSubject, { kind: 'specification' }>;
  },
): Promise<CheckoutHold | undefined> {
  const held = claims.filter(
    (claim) => claim.phase !== 'settled' && claim.intent.attempt !== undefined,
  );
  const ordered = [
    ...held.filter((claim) => claim.phase === 'unknown'),
    ...held.filter((claim) => claim.phase !== 'unknown'),
  ];
  for (const claim of ordered) {
    const { attemptId } = claim.intent.attempt!;
    const journal = await sources.journal(attemptId);
    const subject = journal?.subject ?? (await sources.recorded?.(attemptId));
    if (!subject) {
      continue;
    }

    return {
      kind: claim.phase === 'unknown' ? 'agent-outcome-unknown' : 'agent-working',
      subject: {
        specId: subject.specId,
        ...(subject.kind === 'task' ? { taskId: subject.taskId } : {}),
        title: await sources.title(subject),
      },
      sessionId: journal?.actor.details.sessionId ?? claim.intent.ownerId,
    };
  }

  return sessionTurnHold(claims, sources);
}

/** The hold of a claim nothing names by its work: the caller tried the attempts' claims before. */
async function sessionTurnHold(
  claims: readonly HoldingClaim[],
  sources: {
    title(subject: WorkflowSubject): Promise<string>;
    turnSubject?: Extract<WorkflowSubject, { kind: 'specification' }>;
  },
): Promise<CheckoutHold | undefined> {
  const subject = sources.turnSubject;
  const turns = claims.filter((claim) => claim.phase !== 'settled');
  const claim = turns.find((entry) => entry.phase === 'unknown') ?? turns[0];
  if (!subject || !claim) {
    return undefined;
  }

  return {
    kind: claim.phase === 'unknown' ? 'agent-outcome-unknown' : 'agent-working',
    subject: { specId: subject.specId, title: await sources.title(subject) },
    sessionId: claim.intent.ownerId,
    sessionTurn: true,
  };
}
