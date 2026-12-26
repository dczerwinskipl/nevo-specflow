import type { AgentNoteAttention, AgentNoteEntry } from '@nevo/specflow-contracts/documents';

import { openNotesHoldCompletionOf } from '../operations/completion-point';
import {
  asksOwnerToCarryOut,
  withCarrier,
  type CarrierContext,
} from '../operations/decision-carrier';
import { carrierContextOf, type DecisionReader } from '../operations/decision-facts';
import type { ExecutionSnapshot } from '../state/store';

/** What decides whether a note needs the owner, besides its own state. */
export interface AttentionContext extends CarrierContext {
  /** The Specification's workflow ended: its notes do not change any more. */
  readonly ended: boolean;
  /**
   * Every open note nobody accounted for holds the Specification's completion now
   * (`openNotesHoldCompletion`): a postponed one is due, whatever the Tasks did.
   */
  readonly holdsCompletion: boolean;
}

/** The context of `snapshot`'s Specification; without a snapshot nothing is known against a note. */
export async function attentionContextOf(
  reader: Pick<DecisionReader, 'catalogue' | 'decisionAutomation'>,
  snapshot: ExecutionSnapshot | undefined,
): Promise<AttentionContext> {
  return {
    ...(await carrierContextOf(reader, snapshot)),
    ended: snapshot?.specification?.value.run.position.state === 'terminal',
    holdsCompletion: openNotesHoldCompletionOf(reader.catalogue, snapshot),
  };
}

/**
 * Why a note needs the owner's attention, or `undefined`: the one rule behind every "needs
 * attention" (HTTP, CLI, UI), computed from the folded state and never stored. A decision request
 * needs it while it waits for the owner, or when carrying it out does (`carrier`): the owner starts the
 * agent, or answers it. Any other open note needs it unless it is given to a Task that still works, or it is
 * postponed, not due and holds nothing.
 */
export function noteAttention(
  entry: AgentNoteEntry,
  context: AttentionContext,
): AgentNoteAttention | undefined {
  const { state } = entry;
  if (context.ended || state.status !== 'open' || state.plan !== undefined) {
    return undefined;
  }

  if (state.decision !== undefined) {
    const { phase, conflict, carrier } = state.decision;
    if (phase === 'awaiting-owner') {
      return {
        kind: 'decide',
        reason: conflict !== undefined ? 'decisions-conflict' : 'decision-requested',
      };
    }

    if (asksOwnerToCarryOut(carrier)) {
      return { kind: 'decide', reason: 'decision-not-carried-out' };
    }

    return carrier?.kind === 'session' && carrier.state === 'asks'
      ? { kind: 'decide', reason: 'decision-agent-asks' }
      : undefined;
  }

  if (state.postponed !== undefined) {
    return state.postponed.due || context.holdsCompletion
      ? { kind: 'review', reason: 'postponed-due' }
      : undefined;
  }

  const lost = state.reopened ?? state.fallback;
  const decided = entry.events.find((event) => event.id === state.statusEventId);

  return {
    kind: 'review',
    reason:
      lost !== undefined
        ? lost.reason
        : state.declined !== undefined
          ? 'task-declined'
          : state.diverged !== undefined
            ? 'conflict'
            : decided?.change.kind === 'reopen'
              ? 'reopened'
              : 'new',
  };
}

/** The entry with who carries its decision out and its `state.attention`, when it has any. */
export function withAttention(read: AgentNoteEntry, context: AttentionContext): AgentNoteEntry {
  const entry = withCarrier(read, context);
  const attention = noteAttention(entry, context);

  return attention === undefined ? entry : { ...entry, state: { ...entry.state, attention } };
}
