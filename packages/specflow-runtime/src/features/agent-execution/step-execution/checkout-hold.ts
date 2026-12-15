import type { AgentAttemptJournal, CheckoutHold, WorkflowSubject } from '@nevo/specflow-engine';

/** An execution claim as the hold reads it: its phase and the intent's owner and attempt. */
export interface HoldingClaim {
  readonly phase: 'admitted' | 'dispatched' | 'unknown' | 'settled';
  readonly intent: { readonly ownerId: string; readonly attempt?: { readonly attemptId: string } };
}

/**
 * The agent holding a checkout, from that checkout's claims: the first unsettled claim of an agent attempt's Turn whose journal
 * exists, the ones SpecFlow cannot tell the outcome of (`unknown`) first. A claim whose journal is
 * gone (removed by hand) names nothing, so the next one is tried. Git-free.
 *
 * A Turn without an attempt (a Session's own Turn, #328 S2) holds the checkout just the same: the
 * write admission refuses every foreign claim. With `turnSubject` (the Specification the checkout is
 * read for) such a claim is named too, by its Session (`sessionTurn`); its claim does not say which
 * Specification it works on, so `subject` is the one read and clients do not name it as the work.
 * Attempt Turns are named first.
 */
export async function checkoutHoldOf(
  claims: readonly HoldingClaim[],
  sources: {
    journal(attemptId: string): Promise<AgentAttemptJournal | undefined>;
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
    const journal = await sources.journal(claim.intent.attempt!.attemptId);
    if (!journal) {
      continue;
    }

    const { subject } = journal;

    return {
      kind: claim.phase === 'unknown' ? 'agent-outcome-unknown' : 'agent-working',
      subject: {
        specId: subject.specId,
        ...(subject.kind === 'task' ? { taskId: subject.taskId } : {}),
        title: await sources.title(subject),
      },
      sessionId: journal.actor.details.sessionId ?? claim.intent.ownerId,
    };
  }

  return sessionTurnHold(claims, sources);
}

async function sessionTurnHold(
  claims: readonly HoldingClaim[],
  sources: {
    title(subject: WorkflowSubject): Promise<string>;
    turnSubject?: Extract<WorkflowSubject, { kind: 'specification' }>;
  },
): Promise<CheckoutHold | undefined> {
  const subject = sources.turnSubject;
  const turns = claims.filter(
    (claim) => claim.phase !== 'settled' && claim.intent.attempt === undefined,
  );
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
