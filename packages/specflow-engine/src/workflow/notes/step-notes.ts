import type {
  AgentNote,
  AgentNoteEntry,
  AgentNoteEvent,
  AgentNoteStatus,
} from '@nevo/specflow-contracts/documents';

import { agentAttemptBindingOf, type WorkflowRun, type WorkflowSubject } from '../state/model';

/**
 * The agent notes an attempt's step context carries (#350 S3, ADR 0032): what the brief shows the
 * agent about the notes it may handle. The selection is structural (the subject and the run's
 * history), never by archetype, and reads only the notes' folded state:
 *
 * - *open*: effective status `open` (a derived reopen and an unresolved conflict included) in the
 *   subject's scope: a Task subject the notes whose effective target is its Task; a Specification
 *   subject every note of the Specification, whatever its target (its scope may change them all);
 * - *resolved in the work under review*: in the same scope, a `done` or `rejected` note whose
 *   deciding event an agent attempt of this run recorded before the current attempt. The window is
 *   the run's whole history before the current attempt, so a review run again after requested changes
 *   still sees what the first implementation attempt resolved (owner refinement P4). The owner's and
 *   ad-hoc Turns' changes are not work under review and are left out.
 *
 * Each group keeps its first {@link STEP_NOTES_BRIEF_LIMITS} entries (open oldest first, resolved by
 * when they were decided) and counts all of them, so the brief names how many it leaves out.
 */

/** Entries kept per group; the rest are counted (`openTotal`, `resolvedTotal`). */
export const STEP_NOTES_BRIEF_LIMITS = { open: 20, resolved: 20 } as const;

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
}

export interface StepNotesInput {
  readonly entries: readonly AgentNoteEntry[];
  readonly subject: WorkflowSubject;
  /** The subject's run and its active attempt (the one the context is for). */
  readonly run: WorkflowRun;
  readonly step: string;
  readonly attempt: number;
}

function openAgainOf(entry: AgentNoteEntry): StepNoteOpenAgain | undefined {
  const { state } = entry;
  if (state.reopened !== undefined) {
    return {
      kind: state.reopened.reason,
      taskId: state.reopened.taskId,
      ...(state.reopened.taskTitle !== undefined ? { taskTitle: state.reopened.taskTitle } : {}),
    };
  }

  if (state.diverged?.heads.some((head) => head.status !== 'open')) {
    return { kind: 'conflict' };
  }

  const decided = entry.events.find((event) => event.id === state.statusEventId);
  if (decided?.change.kind === 'reopen') {
    return {
      kind: 'reopened',
      reason: decided.change.reason,
      by: decided.author.kind === 'owner' ? 'owner' : 'agent',
    };
  }

  return undefined;
}

/** The step notes of an active attempt, or `undefined` when no note is open or resolved in scope. */
export function selectStepNotes(input: StepNotesInput): StepNotes | undefined {
  const taskId = input.subject.kind === 'task' ? input.subject.taskId : undefined;
  const inScope = input.entries.filter(
    (entry) => taskId === undefined || entry.state.target.taskId === taskId,
  );
  const current = input.run.attempts.find(
    (record) => record.step === input.step && record.attempt === input.attempt,
  );
  const window = new Set(
    input.run.attempts.flatMap((record) => {
      const binding = agentAttemptBindingOf(record);

      return current !== undefined && record.sequence < current.sequence && binding
        ? [binding.attemptId]
        : [];
    }),
  );

  const open = inScope.flatMap((entry): StepNote[] => {
    if (entry.state.status !== 'open') {
      return [];
    }

    const openAgain = openAgainOf(entry);

    return [
      {
        note: entry.note,
        status: 'open',
        target: entry.state.target,
        ...(openAgain !== undefined ? { openAgain } : {}),
      },
    ];
  });

  const resolved = inScope
    .flatMap((entry): { note: StepNote; at: string; id: string }[] => {
      const decided = entry.events.find((event) => event.id === entry.state.statusEventId);
      const { author } = decided ?? {};
      if (
        entry.state.status === 'open' ||
        decided === undefined ||
        author?.kind !== 'attempt' ||
        !window.has(author.attemptId) ||
        (decided.change.kind !== 'resolve' && decided.change.kind !== 'reject')
      ) {
        return [];
      }

      return [
        {
          at: decided.at,
          id: decided.id,
          note: {
            note: entry.note,
            status: entry.state.status,
            target: entry.state.target,
            decision: {
              change: decided.change,
              step: author.step,
              ...(author.stepTitle !== undefined ? { stepTitle: author.stepTitle } : {}),
              attempt: author.attempt,
            },
          },
        },
      ];
    })
    .sort((left, right) =>
      left.at === right.at ? left.id.localeCompare(right.id) : left.at < right.at ? -1 : 1,
    )
    .map(({ note }) => note);

  if (open.length === 0 && resolved.length === 0) {
    return undefined;
  }

  return {
    open: open.slice(0, STEP_NOTES_BRIEF_LIMITS.open),
    openTotal: open.length,
    resolved: resolved.slice(0, STEP_NOTES_BRIEF_LIMITS.resolved),
    resolvedTotal: resolved.length,
  };
}
