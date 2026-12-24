import type {
  AgentNote,
  AgentNoteDecisionState,
  AgentNoteEvent,
  AgentNoteFallbackReason,
  AgentNoteRef,
  AgentNoteStatus,
} from '@nevo/specflow-contracts/documents';

import type { UnreadableNoteFile } from '../state/store';

/**
 * The agent notes part of the step context (`StepContext.notes`, ADR 0032 "Delivery to agents"):
 * the contract the step context owns. The notes slice selects them (`selectStepNotes`) and imports
 * these types, never the reverse.
 */

/** Why an open note needs handling again. */
export type StepNoteOpenAgain =
  /** A reopen event: its reason, by the owner or an agent. */
  | { readonly kind: 'reopened'; readonly reason: string; readonly by: 'owner' | 'agent' }
  /** An agent of a Task it was given to said that Task did not do it, and why. */
  | {
      readonly kind: 'declined';
      readonly taskId: string;
      readonly taskTitle?: string;
      readonly reason: string;
    }
  /** Its `task-created`/`task-updated` resolution's Task was removed, cancelled or ended without a statement about it (derived). */
  | {
      readonly kind: 'task-removed' | 'task-cancelled' | 'task-finished';
      readonly taskId: string;
      readonly taskTitle?: string;
    }
  /** Changed in two places that disagree (merged checkouts); decided by nobody yet. */
  | { readonly kind: 'conflict' };

/**
 * How a note in the resolved group was settled, and by which attempt of this run: resolved,
 * rejected, or moved to another target (`retarget`: its status did not change, #374).
 */
export interface StepNoteDecision {
  readonly change: Extract<AgentNoteEvent['change'], { kind: 'resolve' | 'reject' | 'retarget' }>;
  readonly step: string;
  readonly stepTitle?: string;
  readonly attempt: number;
  /** The deciding attempt ended without its attempt commit: how (ADR 0032 P3). */
  readonly endedWithoutCommit?: 'taken-over' | 'returned' | 'abandoned';
  /**
   * The deciding attempt suspended its step (an escalating transition, #328): whatever it
   * committed is unfinished, unverified work in progress, not a finished step.
   */
  readonly suspended?: true;
  /**
   * The owner interrupted the deciding attempt (ADR 0036): what it committed is unfinished,
   * unverified work in progress, which the step's next attempt continues.
   */
  readonly interrupted?: true;
}

/**
 * An open note recorded about a Task that was removed, cancelled or finished: it is about the whole
 * Specification now (derived, ADR 0032), and this names the Task it was about.
 */
export interface StepNoteFallback {
  readonly reason: AgentNoteFallbackReason;
  readonly taskId: string;
  readonly taskTitle?: string;
}

export interface StepNote {
  readonly note: AgentNote;
  /** Effective, but `done` for a note resolved into a Task that still works: handled for this work. */
  readonly status: AgentNoteStatus;
  /** The effective target: a Task, or (no `taskId`) the whole Specification. */
  readonly target: { readonly taskId?: string };
  /** Open notes only: why it needs handling again, when it was handled before. */
  readonly openAgain?: StepNoteOpenAgain;
  /** Open notes only: the Task it was recorded about, when it falls back to the Specification. */
  readonly fallback?: StepNoteFallback;
  /** Open notes only: the other Tasks the owner gave the note to; each closes its own part of it. */
  readonly sharedWith?: readonly { readonly taskId: string; readonly taskTitle: string }[];
  /** Resolved group only. */
  readonly decision?: StepNoteDecision;
  /**
   * Open notes only: a decision request (#328 S2): its phase, what is to be decided, the recommended
   * checkpoint and the owner's current decision (its id is what a resolution names). Listed first.
   */
  readonly decisionRequest?: AgentNoteDecisionState;
}

/**
 * A note resolved `task-created`/`task-updated` naming the attempt's Task: why the Task exists or
 * what it was changed to cover. `task.md` stays the Task's scope, and the Task's finish has to say
 * whether the note is done.
 */
export interface StepNoteOrigin {
  readonly note: AgentNote;
  readonly resolution: 'task-created' | 'task-updated';
  readonly reason: string;
  readonly refs?: readonly AgentNoteRef[];
  /** Who recorded the resolution: an agent attempt (its step), the owner, or a Session's Turn. */
  readonly by:
    | {
        readonly kind: 'attempt';
        readonly step: string;
        readonly stepTitle?: string;
        readonly attempt: number;
      }
    | { readonly kind: 'owner' | 'session' };
}

export interface StepNotes {
  readonly open: readonly StepNote[];
  readonly openTotal: number;
  readonly resolved: readonly StepNote[];
  readonly resolvedTotal: number;
  /** The ids of the resolved notes past the cap, in the group's order. */
  readonly resolvedOmitted: readonly string[];
  /** A Task attempt: the notes resolved by creating or updating its Task, when there are any. */
  readonly origin?: { readonly notes: readonly StepNoteOrigin[]; readonly total: number };
  /**
   * A Task attempt: how many notes are in the Task's work with no statement yet, in any group and
   * past every cap. The finish that completes the Task has to account for all of them.
   */
  readonly toAccount?: number;
  /** The note files that do not read back, when there are any: their notes are in no group. */
  readonly unreadable?: readonly UnreadableNoteFile[];
}
