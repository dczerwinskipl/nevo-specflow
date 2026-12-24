import type { AgentNoteAttention, AgentNoteEntry } from '@nevo/specflow-contracts/documents';

import type { ExecutionCatalogue } from '../definitions/catalogue';
import { openNotesHoldCompletionOf } from '../operations/completion-point';
import { decisionFactsOf } from '../operations/decision-facts';
import type { ExecutionSnapshot } from '../state/store';

/** What decides whether a note needs the owner, besides its own state. */
export interface AttentionContext {
  /** The Specification's workflow ended: its notes do not change any more. */
  readonly ended: boolean;
  /** No step will carry out a decision decided in place (`DecisionExecutor` `none`). */
  readonly noExecutor: boolean;
  /**
   * Every open note nobody accounted for holds the Specification's completion now
   * (`openNotesHoldCompletion`): a postponed one is due, whatever the Tasks did.
   */
  readonly holdsCompletion: boolean;
}

/** The context of `snapshot`'s Specification; without a snapshot nothing is known against a note. */
export function attentionContextOf(
  catalogue: ExecutionCatalogue,
  snapshot: ExecutionSnapshot | undefined,
): AttentionContext {
  return {
    ended: snapshot?.specification?.value.run.position.state === 'terminal',
    noExecutor:
      snapshot !== undefined && decisionFactsOf(catalogue, snapshot)?.executor.kind === 'none',
    holdsCompletion: openNotesHoldCompletionOf(catalogue, snapshot),
  };
}

/**
 * Why a note needs the owner's attention, or `undefined`: the one rule behind every "needs
 * attention" (HTTP, CLI, UI), computed from the folded state and never stored. A decision request
 * needs it while it waits for the owner, or when no step will carry the decision out; any other open
 * note unless it is given to a Task that still works, or it is postponed, not due and holds nothing.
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
    return state.decision.phase === 'awaiting-owner'
      ? {
          kind: 'decide',
          reason:
            state.decision.conflict !== undefined ? 'decisions-conflict' : 'decision-requested',
        }
      : context.noExecutor
        ? { kind: 'decide', reason: 'decision-not-carried-out' }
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

/** The entry with its `state.attention`, when it needs any. */
export function withAttention(entry: AgentNoteEntry, context: AttentionContext): AgentNoteEntry {
  const attention = noteAttention(entry, context);

  return attention === undefined ? entry : { ...entry, state: { ...entry.state, attention } };
}
