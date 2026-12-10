import type {
  AgentNote,
  AgentNoteEvent,
  AgentNoteStatus,
} from '@nevo/specflow-contracts/documents';

/**
 * The agent notes part of the step context (`StepContext.notes`, ADR 0032 "Delivery to agents"):
 * the contract the step context owns. The notes slice selects them (`selectStepNotes`) and imports
 * these types, never the reverse.
 */

/** Why an open note needs handling again. */
export type StepNoteOpenAgain =
  /** A reopen event: its reason, by the owner or an agent. */
  | { readonly kind: 'reopened'; readonly reason: string; readonly by: 'owner' | 'agent' }
  /** Its `task-created`/`task-updated` resolution's Task was removed or cancelled (derived). */
  | {
      readonly kind: 'task-removed' | 'task-cancelled';
      readonly taskId: string;
      readonly taskTitle?: string;
    }
  /** Changed in two places that disagree (merged checkouts); decided by nobody yet. */
  | { readonly kind: 'conflict' };

/** How a note in the resolved group was decided, and by which attempt of this run. */
export interface StepNoteDecision {
  readonly change: Extract<AgentNoteEvent['change'], { kind: 'resolve' | 'reject' }>;
  readonly step: string;
  readonly stepTitle?: string;
  readonly attempt: number;
  /** The deciding attempt ended without its attempt commit: how (ADR 0032 P3). */
  readonly endedWithoutCommit?: 'taken-over' | 'returned' | 'abandoned';
}

export interface StepNote {
  readonly note: AgentNote;
  readonly status: AgentNoteStatus;
  /** The effective target: a Task, or (no `taskId`) the whole Specification. */
  readonly target: { readonly taskId?: string };
  /** Open notes only: why it needs handling again, when it was handled before. */
  readonly openAgain?: StepNoteOpenAgain;
  /** Resolved group only. */
  readonly decision?: StepNoteDecision;
}

export interface StepNotes {
  readonly open: readonly StepNote[];
  readonly openTotal: number;
  readonly resolved: readonly StepNote[];
  readonly resolvedTotal: number;
  /** The ids of the resolved notes past the cap, in the group's order. */
  readonly resolvedOmitted: readonly string[];
}
