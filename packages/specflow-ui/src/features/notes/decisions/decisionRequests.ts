import {
  isOwnerNoteSource,
  type AgentNoteEntry,
  type AgentNoteEvent,
} from '@nevo/specflow-contracts/documents';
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

/** The phase of a decision request; undefined for an ordinary note. */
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

  return decision.phase ?? 'awaiting-owner';
}

/** Whether the request waits for the owner or for an agent: what completion waits for. */
export const isOpenDecision = (phase: DecisionPhase | undefined) =>
  phase === 'awaiting-owner' || phase === 'awaiting-execution';

const rankOf = (entry: AgentNoteEntry) => {
  const phase = decisionPhaseOf(entry);

  return phase === 'awaiting-owner' ? 0 : phase === 'awaiting-execution' ? 1 : 2;
};

const escalatedAt = (entry: AgentNoteEntry) =>
  entry.state.decision?.escalation?.at ?? entry.note.createdAt;

/**
 * Open decision requests first (waiting for the owner, then decided and not carried out; oldest
 * first in each), the other notes after them in their own order: the Notes list, the Overview
 * preview, Needs you and the completion note use this one order.
 */
export function decisionsFirst(entries: readonly AgentNoteEntry[]): AgentNoteEntry[] {
  const open = entries
    .filter((entry) => rankOf(entry) < 2)
    .sort((a, b) => rankOf(a) - rankOf(b) || escalatedAt(a).localeCompare(escalatedAt(b)));

  return [...open, ...entries.filter((entry) => rankOf(entry) === 2)];
}

/** The `decide` events of a request, with whether each is in force, replaced or conflicting. */
export function decisionEvents(
  entry: AgentNoteEntry,
): ReadonlyMap<string, 'current' | 'superseded' | 'conflicted'> {
  const decision = entry.state.decision;
  const conflicting = new Set(decision?.conflict?.decisions ?? []);
  const result = new Map<string, 'current' | 'superseded' | 'conflicted'>();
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
          : 'superseded',
    );
  }

  return result;
}

/**
 * The creation of a decision request by the owner: their note and its `escalate`, recorded in one
 * change, read as one History entry.
 */
export function isOwnerCreation(entry: AgentNoteEntry, event: AgentNoteEvent): boolean {
  return (
    isOwnerNoteSource(entry.note.source) &&
    event.change.kind === 'escalate' &&
    event.previous === null &&
    event.at === entry.note.createdAt
  );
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

  return hold ? { sessionId: hold.sessionId, work: hold.subject.title } : undefined;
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
