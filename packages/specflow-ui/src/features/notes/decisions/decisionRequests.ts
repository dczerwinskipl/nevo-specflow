import type { AgentNoteEntry, AgentNoteEvent } from '@nevo/specflow-contracts/documents';
import type { WorkflowActionProjection } from '@nevo/specflow-contracts/workflow';
import { message } from '../../../i18n/message';
import { prepareSessionMessage } from '../../sessions';

/*
 * Decision requests (#328 S2, ADR 0034) as the Notes screens read them: an agent note whose history
 * holds an `escalate` or `decide` carries `state.decision`, folded by the Runtime. Its phase, the
 * decision in force and the conflict come from there; who carries out a decision and the checkpoints
 * a return may name come from the Specification's projection (`decisions`), never derived here.
 */

/** How a decision request reads: its phase while open, left open on an abandoned run, or settled. */
export type DecisionPhase = 'awaiting-owner' | 'awaiting-execution' | 'left-open' | 'settled';

/** The phase of a decision request; undefined for an ordinary note, and while it is given to a Task. */
export function decisionPhaseOf(
  entry: AgentNoteEntry,
  specEnded = false,
): DecisionPhase | undefined {
  const decision = entry.state.decision;
  if (!decision) {
    return undefined;
  }

  if (entry.state.status !== 'open') {
    return 'settled';
  }

  // A completed run had none open (the completion guard): an ended run with one was abandoned.
  if (specEnded) {
    return 'left-open';
  }

  return decision.phase;
}

/** Whether the request waits for the owner or for an agent: what completion waits for. */
export const isOpenDecision = (phase: DecisionPhase | undefined) =>
  phase === 'awaiting-owner' || phase === 'awaiting-execution';

/** When a request was raised: open requests are listed oldest first. */
export const escalatedAt = (entry: AgentNoteEntry) =>
  entry.state.decision?.escalation?.at ?? entry.note.createdAt;

/** What became of a decision: in force, replaced, in conflict, or given back by an agent. */
export type DecidedAs = 'current' | 'superseded' | 'conflicted' | 'given-back';

/**
 * The `escalate` events with which an agent gave a decided request back to the owner, each with the
 * decision it gave back: the one in force in the changes it follows, never the latest by time (two
 * clones may be merged). Every other `escalate` asks for a decision.
 */
function givenBack(entry: AgentNoteEntry): ReadonlyMap<string, string> {
  const byId = new Map(entry.events.map((event) => [event.id, event]));
  const known = new Map<string, string | undefined>();
  /** The decision in force before `event`: none when the changes it joins do not hold the same one. */
  const before = (event: AgentNoteEvent): string | undefined => {
    const [first, ...others] = [event.previous, ...(event.supersedes ?? [])].map((id) => {
      const parent = id === null ? undefined : byId.get(id);

      return parent && after(parent);
    });

    return others.every((decision) => decision === first) ? first : undefined;
  };

  const after = (event: AgentNoteEvent): string | undefined => {
    if (!known.has(event.id)) {
      const { kind } = event.change;
      known.set(
        event.id,
        kind === 'decide'
          ? event.id
          : kind === 'escalate' || kind === 'reject'
            ? undefined
            : before(event),
      );
    }

    return known.get(event.id);
  };

  return new Map(
    entry.events.flatMap((event): [string, string][] => {
      const decision = event.change.kind === 'escalate' ? before(event) : undefined;

      return decision === undefined ? [] : [[event.id, decision]];
    }),
  );
}

/** Whether the event gave a decided request back to the owner. */
export const isGiveBack = (entry: AgentNoteEntry, event: AgentNoteEvent): boolean =>
  givenBack(entry).has(event.id);

/** The event that gave the request back, while it waits for the owner again because of it. */
export function givenBackBy(entry: AgentNoteEntry): AgentNoteEvent | undefined {
  const { decision, statusEventId } = entry.state;

  return decision?.phase === 'awaiting-owner' && statusEventId === decision.escalation?.eventId
    ? entry.events.find((event) => event.id === statusEventId && isGiveBack(entry, event))
    : undefined;
}

/** What the Decision section says is to be decided: the question itself, not why it came back. */
export function questionOf(entry: AgentNoteEntry): AgentNoteEvent | undefined {
  const asked = entry.events.filter((event) => event.change.kind === 'escalate');

  return givenBackBy(entry)
    ? asked.findLast((event) => !isGiveBack(entry, event))
    : asked.find((event) => event.id === entry.state.decision?.escalation?.eventId);
}

/** The `decide` events of a request, with what became of each. */
export function decisionEvents(entry: AgentNoteEntry): ReadonlyMap<string, DecidedAs> {
  const decision = entry.state.decision;
  const conflicting = new Set(decision?.conflict?.decisions ?? []);
  const returned = new Set(givenBack(entry).values());
  const result = new Map<string, DecidedAs>();
  for (const event of entry.events) {
    if (event.change.kind !== 'decide') {
      continue;
    }

    result.set(
      event.id,
      conflicting.has(event.id)
        ? 'conflicted'
        : event.id === decision?.current?.eventId
          ? 'current'
          : returned.has(event.id)
            ? 'given-back'
            : 'superseded',
    );
  }

  return result;
}

/**
 * What holds the Specification's checkout now, from its projection: the agent attempt of its active
 * step while its Turn runs (or may run), or an agent of another of its subjects (`checkoutHold`).
 * Every owner write of a note is refused meanwhile (`WORKFLOW_SPECIFICATION_BUSY`).
 */
export interface CheckoutBusy {
  readonly sessionId?: string;
  /** What runs: the step or the Task the agent works on. */
  readonly work?: string;
}

export function checkoutBusyOf(
  projection: WorkflowActionProjection | undefined,
): CheckoutBusy | undefined {
  const attempt = projection?.agentAttempt;
  if (attempt && ['working', 'stopping', 'unknown'].includes(attempt.turn.state)) {
    const position = projection?.position;
    const work =
      position && (position.kind === 'active' || position.kind === 'awaiting-confirmation')
        ? position.step.title
        : attempt.step;

    return { sessionId: attempt.sessionId, work };
  }

  const hold = projection?.checkoutHold;
  if (!hold) {
    return undefined;
  }

  if (!('subject' in hold)) {
    return {};
  }

  // A Session's own Turn: its claim names the Session only, never which Specification it works on.
  return { sessionId: hold.sessionId, ...(hold.sessionTurn ? {} : { work: hold.subject.title }) };
}

/**
 * Why a return cannot be decided now, said where the returns are offered: an agent's result waits
 * for the owner's confirmation, or the active step's attempt is an agent's (take it over first).
 */
export type ReturnBlock =
  | { readonly kind: 'confirmation'; readonly step: string }
  | { readonly kind: 'agent-attempt'; readonly step: string };

export function returnBlockOf(
  projection: WorkflowActionProjection | undefined,
): ReturnBlock | undefined {
  const position = projection?.position;
  if (position?.kind === 'awaiting-confirmation') {
    return { kind: 'confirmation', step: position.step.title };
  }

  return position?.kind === 'active' && projection?.agentAttempt
    ? { kind: 'agent-attempt', step: position.step.title }
    : undefined;
}

/**
 * "Carry out in a session": an ordinary Specification Session (no other rights) whose first message
 * names the request and the decision in force, prepared in its Composer for the owner to send. Without
 * the decision at hand (from Needs you) the message asks the agent to read the note first.
 */
export function prepareDecisionSession(
  specId: string,
  note: { readonly id: string; readonly title: string },
  decision?: { readonly eventId: string; readonly instruction: string },
): void {
  prepareSessionMessage(specId, {
    purpose: message('agentNotes.decision.session.purpose', { title: note.title }),
    message: decision
      ? message('agentNotes.decision.session.message', {
          specId,
          noteId: note.id,
          title: note.title,
          decisionId: decision.eventId,
          instruction: decision.instruction,
        })
      : message('agentNotes.decision.session.messageRead', {
          specId,
          noteId: note.id,
          title: note.title,
        }),
  });
}
