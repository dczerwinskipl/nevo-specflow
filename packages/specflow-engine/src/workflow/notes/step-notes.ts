import type { AgentNoteEntry } from '@nevo/specflow-contracts/documents';

import type {
  StepNote,
  StepNoteOpenAgain,
  StepNoteOrigin,
  StepNotes,
} from '../operations/step-notes';
import { agentAttemptBindingOf, type WorkflowRun, type WorkflowSubject } from '../state/model';
import type { UnreadableNoteFile } from '../state/store';
import { unaccountedNotes } from './accounting';

/**
 * The agent notes an attempt's step context carries (#350 S3, ADR 0032): what the brief shows the
 * agent about the notes it may handle. The selection is structural (the subject and the run's
 * history), never by archetype, and reads only the notes' folded state:
 *
 * - *open*: effective status `open` (a derived reopen and an unresolved conflict included) about the
 *   subject: a Task subject the notes whose effective target is its Task; a Specification subject
 *   the notes about the whole Specification (no target). Relevance is the target, not what the scope
 *   may change: the agent still reads and changes any other note through the CLI. A note the owner
 *   gave to several Tasks is open for each one that has not handled its part. Left out: a note
 *   resolved into a Task that still works (handled; its origin below) and one the owner postponed,
 *   until it is due;
 * - *resolved in the work under review*: a resolved or rejected note, whatever its target, whose
 *   deciding event an agent attempt of this run recorded before the current attempt: that decision
 *   is part of the work under review (a breakdown review checks the planner's `task-created`
 *   resolutions, also of a note about a Task), so the run window, not the target, makes it relevant.
 *   A note whose latest change is a `retarget` by such an attempt is in it too (#374): moving a note
 *   to a Task settles it for a `notes` gate without changing its status, so the review sees where
 *   it went and why. A note in the open group is not repeated here.
 *   The window is
 *   the run's whole history before the current attempt, so a review run again after requested changes
 *   still sees what the first implementation attempt resolved (owner refinement P4). The owner's and
 *   ad-hoc Turns' changes are not work under review and are left out. A deciding attempt that ended
 *   without its commit (taken over, returned, abandoned) stays in, marked (`endedWithoutCommit`): its
 *   resolution may have been committed without its fix (ADR 0032 P3). One that suspended its step
 *   (an escalating transition, #328) is marked `suspended`, and one the owner interrupted (ADR 0036)
 *   `interrupted`: what it committed is unfinished, unverified work in progress.
 *
 * - *origin* (a Task subject only): a note, not open again, whose deciding event resolved it `task-created` or
 *   `task-updated` naming this Task, by anyone: why the Task exists or what it was changed to cover.
 *   `task.md` stays the scope; a note already in the resolved group is not repeated. Oldest decided
 *   first.
 * - `toAccount` (a Task subject only): how many notes the finish that completes the Task has to state
 *   the outcome of (`unaccountedNotes`), whatever group they are in.
 * - `unreadable`: the note files that do not read back, whatever they are about: nobody knows whether
 *   the note is the subject's, so its agent is told instead of working as if there were none.
 *
 * An open note about the whole Specification includes one that fell back from a removed, cancelled
 * or finished Task (`fallback`, ADR 0032), so it reaches a Specification step instead of nobody, and
 * every open decision request (#328 S2, always about the whole Specification), listed first with its
 * phase and the owner's current decision.
 *
 * Each group keeps its first {@link STEP_NOTES_BRIEF_LIMITS} entries (open oldest first, resolved
 * newest decided first, so a cut drops the earliest rounds) and counts all of them; the ids of the
 * resolved notes past the cap are kept (`resolvedOmitted`), so the brief names them.
 */

/** Entries kept per group; the rest are counted (`openTotal`, `resolvedTotal`). */
export const STEP_NOTES_BRIEF_LIMITS = { open: 20, resolved: 20, origin: 10 } as const;

export interface StepNotesInput {
  readonly entries: readonly AgentNoteEntry[];
  /** The note files that do not read back. */
  readonly unreadable?: readonly UnreadableNoteFile[];
  readonly subject: WorkflowSubject;
  /** The subject's run and its active attempt (the one the context is for). */
  readonly run: WorkflowRun;
  readonly step: string;
  readonly attempt: number;
  /** Whether a step's transition escalates (suspends the step, #328); absent: none does. */
  readonly escalates?: (step: string, transition: string) => boolean;
}

function openAgainOf(entry: AgentNoteEntry): StepNoteOpenAgain | undefined {
  const { state } = entry;
  if (state.declined !== undefined) {
    const { taskId, taskTitle, reason } = state.declined;

    return {
      kind: 'declined',
      taskId,
      ...(taskTitle !== undefined ? { taskTitle } : {}),
      reason,
    };
  }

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

/**
 * The step notes of an active attempt, or `undefined` when no note is open or resolved in scope and
 * every note file reads back.
 */
export function selectStepNotes(input: StepNotesInput): StepNotes | undefined {
  const taskId = input.subject.kind === 'task' ? input.subject.taskId : undefined;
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

  const open = input.entries.flatMap((entry): StepNote[] => {
    if (!isOpenFor(entry, taskId)) {
      return [];
    }

    const openAgain = openAgainOf(entry);
    const fallback = entry.state.fallback;
    const decisionRequest = entry.state.decision;
    const { plan } = entry.state;
    const others = plan?.by === 'plan' ? plan.tasks.filter((task) => task.taskId !== taskId) : [];

    return [
      {
        note: entry.note,
        status: 'open',
        target: taskId !== undefined ? { taskId } : entry.state.target,
        ...(openAgain !== undefined ? { openAgain } : {}),
        ...(fallback !== undefined ? { fallback } : {}),
        ...(decisionRequest !== undefined ? { decisionRequest } : {}),
        ...(others.length > 0
          ? { sharedWith: others.map(({ taskId: id, taskTitle }) => ({ taskId: id, taskTitle })) }
          : {}),
      },
    ];
  });
  // Decision requests first (#328 S2): waiting for the owner, then decided; each oldest first.
  const rank = (note: StepNote) =>
    note.decisionRequest === undefined
      ? 2
      : note.decisionRequest.phase === 'awaiting-owner'
        ? 0
        : 1;
  open.sort((left, right) => rank(left) - rank(right));

  const inOpen = new Set(open.map((entry) => entry.note.id));
  const resolved = input.entries
    .flatMap((entry): { note: StepNote; sequence: number; at: string; id: string }[] => {
      const decided = settlingEvent(entry, taskId);
      const { author } = decided ?? {};
      const record = author?.kind === 'attempt' ? window.get(author.attemptId) : undefined;
      if (
        inOpen.has(entry.note.id) ||
        decided === undefined ||
        author?.kind !== 'attempt' ||
        record === undefined ||
        (decided.change.kind !== 'resolve' &&
          decided.change.kind !== 'reject' &&
          decided.change.kind !== 'retarget')
      ) {
        return [];
      }

      const ended = record.outcome?.kind;
      const suspended =
        record.outcome?.kind === 'transition' &&
        input.escalates?.(record.step, record.outcome.transition) === true;

      return [
        {
          sequence: record.sequence,
          at: decided.at,
          id: decided.id,
          note: {
            note: entry.note,
            status: intoTask(entry) ? entry.state.storedStatus : entry.state.status,
            target: entry.state.target,
            decision: {
              change: decided.change,
              step: author.step,
              ...(author.stepTitle !== undefined ? { stepTitle: author.stepTitle } : {}),
              attempt: author.attempt,
              ...(ended === 'taken-over' || ended === 'returned' || ended === 'abandoned'
                ? { endedWithoutCommit: ended }
                : {}),
              ...(suspended ? { suspended: true as const } : {}),
              ...(ended === 'interrupted' ? { interrupted: true as const } : {}),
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

  const inResolved = new Set(resolved.map((entry) => entry.note.id));
  const origin =
    taskId === undefined
      ? []
      : originNotes(input.entries, taskId).filter((entry) => !inResolved.has(entry.note.id));

  const toAccount =
    taskId === undefined ? 0 : unaccountedNotes(input.entries, taskId).inWork.length;

  const unreadable = input.unreadable ?? [];
  if (
    open.length === 0 &&
    resolved.length === 0 &&
    origin.length === 0 &&
    unreadable.length === 0
  ) {
    return undefined;
  }

  return {
    open: open.slice(0, STEP_NOTES_BRIEF_LIMITS.open),
    openTotal: open.length,
    resolved: resolved.slice(0, STEP_NOTES_BRIEF_LIMITS.resolved),
    resolvedTotal: resolved.length,
    resolvedOmitted: resolved.slice(STEP_NOTES_BRIEF_LIMITS.resolved).map((entry) => entry.note.id),
    ...(origin.length > 0
      ? {
          origin: {
            notes: origin.slice(0, STEP_NOTES_BRIEF_LIMITS.origin),
            total: origin.length,
          },
        }
      : {}),
    ...(toAccount > 0 ? { toAccount } : {}),
    ...(unreadable.length > 0 ? { unreadable } : {}),
  };
}

/** Whether a note was resolved into a Task that still works: handled, and not open work. */
const intoTask = (entry: AgentNoteEntry): boolean => entry.state.plan?.by === 'resolution';

/** Whether a note is open work of the subject: a Task, or (`undefined`) the whole Specification. */
function isOpenFor(entry: AgentNoteEntry, taskId: string | undefined): boolean {
  const { state } = entry;
  if (state.status !== 'open' || intoTask(entry)) {
    return false;
  }

  if (state.plan?.by === 'plan') {
    return state.plan.tasks.some((task) => task.taskId === taskId && !task.handled);
  }

  return (
    state.target.taskId === taskId &&
    (state.postponed === undefined || state.postponed.due === true)
  );
}

/**
 * The event that settled a note for the work under review: its deciding `resolve` or `reject` (a
 * closed note, or one resolved into a Task that still works), the subject Task's own part of a note
 * several Tasks close, else its latest change when that is a `retarget` (a move keeps the status).
 * None for an open note moved by nobody, a reopened one, or one in a conflict.
 */
function settlingEvent(entry: AgentNoteEntry, taskId: string | undefined) {
  const { state } = entry;
  if (state.plan?.by === 'plan') {
    return state.plan.tasks.some((task) => task.taskId === taskId && task.handled)
      ? entry.events.findLast(
          ({ author, change }) =>
            change.kind === 'resolve' && author.kind === 'attempt' && author.taskId === taskId,
        )
      : undefined;
  }

  if (state.status !== 'open' || intoTask(entry)) {
    const decided = entry.events.find((event) => event.id === state.statusEventId);

    return decided?.change.kind === 'resolve' || decided?.change.kind === 'reject'
      ? decided
      : undefined;
  }

  const head = entry.events.find((event) => event.id === state.revision);

  return state.diverged === undefined && head?.change.kind === 'retarget' ? head : undefined;
}

/**
 * The notes resolved `task-created`/`task-updated` naming `taskId` that still hold (the
 * Task still works or completed, so not a derived reopen), oldest decided first.
 */
function originNotes(entries: readonly AgentNoteEntry[], taskId: string): StepNoteOrigin[] {
  return entries
    .flatMap((entry) => {
      const decided = entry.events.find((event) => event.id === entry.state.statusEventId);
      const change = decided?.change;
      if (
        (entry.state.status !== 'done' && !intoTask(entry)) ||
        decided === undefined ||
        change?.kind !== 'resolve' ||
        (change.resolution !== 'task-created' && change.resolution !== 'task-updated') ||
        change.taskId !== taskId
      ) {
        return [];
      }

      const { author } = decided;
      const origin: StepNoteOrigin = {
        note: entry.note,
        resolution: change.resolution,
        reason: change.reason,
        ...(change.refs !== undefined ? { refs: change.refs } : {}),
        by:
          author.kind === 'attempt'
            ? {
                kind: 'attempt',
                step: author.step,
                ...(author.stepTitle !== undefined ? { stepTitle: author.stepTitle } : {}),
                attempt: author.attempt,
              }
            : { kind: author.kind },
      };

      return [{ origin, at: decided.at, id: decided.id }];
    })
    .sort((left, right) =>
      left.at === right.at ? left.id.localeCompare(right.id) : left.at < right.at ? -1 : 1,
    )
    .map(({ origin }) => origin);
}
