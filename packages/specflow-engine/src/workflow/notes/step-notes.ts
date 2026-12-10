import type { AgentNoteEntry } from '@nevo/specflow-contracts/documents';

import type { StepNote, StepNoteOpenAgain, StepNotes } from '../operations/step-notes';
import { agentAttemptBindingOf, type WorkflowRun, type WorkflowSubject } from '../state/model';

/**
 * The agent notes an attempt's step context carries (#350 S3, ADR 0032): what the brief shows the
 * agent about the notes it may handle. The selection is structural (the subject and the run's
 * history), never by archetype, and reads only the notes' folded state:
 *
 * - *open*: effective status `open` (a derived reopen and an unresolved conflict included) about the
 *   subject: a Task subject the notes whose effective target is its Task; a Specification subject
 *   the notes about the whole Specification (no target). Relevance is the target, not what the scope
 *   may change: the agent still reads and changes any other note through the CLI;
 * - *resolved in the work under review*: a `done` or `rejected` note, whatever its target, whose
 *   deciding event an agent attempt of this run recorded before the current attempt: that decision
 *   is part of the work under review (a breakdown review checks the planner's `task-created`
 *   resolutions, also of a note about a Task), so the run window, not the target, makes it relevant.
 *   The window is
 *   the run's whole history before the current attempt, so a review run again after requested changes
 *   still sees what the first implementation attempt resolved (owner refinement P4). The owner's and
 *   ad-hoc Turns' changes are not work under review and are left out. A deciding attempt that ended
 *   without its commit (taken over, returned, abandoned) stays in, marked (`endedWithoutCommit`): its
 *   resolution may have been committed without its fix (ADR 0032 P3).
 *
 * Each group keeps its first {@link STEP_NOTES_BRIEF_LIMITS} entries (open oldest first, resolved
 * newest decided first, so a cut drops the earliest rounds) and counts all of them; the ids of the
 * resolved notes past the cap are kept (`resolvedOmitted`), so the brief names them.
 */

/** Entries kept per group; the rest are counted (`openTotal`, `resolvedTotal`). */
export const STEP_NOTES_BRIEF_LIMITS = { open: 20, resolved: 20 } as const;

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
  const about = input.entries.filter((entry) => entry.state.target.taskId === taskId);
  const current = input.run.attempts.find(
    (record) => record.step === input.step && record.attempt === input.attempt,
  );
  // The agent attempts of this run before the current one, by their binding's attempt id.
  const window = new Map(
    input.run.attempts.flatMap((record) => {
      const binding = agentAttemptBindingOf(record);

      return current !== undefined && record.sequence < current.sequence && binding
        ? [[binding.attemptId, record] as const]
        : [];
    }),
  );

  const open = about.flatMap((entry): StepNote[] => {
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

  const resolved = input.entries
    .flatMap((entry): { note: StepNote; sequence: number; at: string; id: string }[] => {
      const decided = entry.events.find((event) => event.id === entry.state.statusEventId);
      const { author } = decided ?? {};
      const record = author?.kind === 'attempt' ? window.get(author.attemptId) : undefined;
      if (
        entry.state.status === 'open' ||
        decided === undefined ||
        author?.kind !== 'attempt' ||
        record === undefined ||
        (decided.change.kind !== 'resolve' && decided.change.kind !== 'reject')
      ) {
        return [];
      }

      const ended = record.outcome?.kind;

      return [
        {
          sequence: record.sequence,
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
              ...(ended === 'taken-over' || ended === 'returned' || ended === 'abandoned'
                ? { endedWithoutCommit: ended }
                : {}),
            },
          },
        },
      ];
    })
    // Newest decided first: the deciding attempt's place in the run, then the event.
    .sort((left, right) =>
      left.sequence !== right.sequence
        ? right.sequence - left.sequence
        : left.at === right.at
          ? right.id.localeCompare(left.id)
          : left.at < right.at
            ? 1
            : -1,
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
    resolvedOmitted: resolved.slice(STEP_NOTES_BRIEF_LIMITS.resolved).map((entry) => entry.note.id),
  };
}
