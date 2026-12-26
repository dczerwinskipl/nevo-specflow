import type { AgentNoteEntry, AgentNoteEvent } from '@nevo/specflow-contracts/documents';
import type { WorkflowActionProjection } from '@nevo/specflow-contracts/workflow';
import { checkoutBusyOf, escalatedAt } from '../decisions/decisionRequests';
import { decidingHeld, ownerMoveOf } from '../read-model';

/**
 * What the Notes page, the Overview preview and the Task screen derive from the list read (ADR 0032).
 * The Runtime folds each note's state and says whether it needs the owner (`state.attention`), which
 * Tasks it is given to (`state.plan`) or how it was postponed; nothing of that is judged again here.
 * Only the list read does not know who works in the checkout, so that comes with `NotesSituation`.
 */

/** What the list shows: what needs the owner (the default), what is planned, or every note. */
export type NotesView = 'attention' | 'planned' | 'all';

export const NOTES_VIEWS: readonly NotesView[] = ['attention', 'planned', 'all'];

/** What happens next with a note, in the order the lists show it. */
const NEXT = [
  'decide',
  'came-back',
  'new',
  'executing',
  'working',
  'waiting',
  'postponed',
  'left-open',
  'done',
  'outside',
  'rejected',
] as const;
export type NoteNext = (typeof NEXT)[number];

/** What the Specification's projection says about all its notes. */
export interface NotesSituation {
  /** Its run ended: its open notes are left open, not work still to come. */
  readonly specEnded: boolean;
  /** An agent works in its checkout: the owner cannot start another one, nor change a note. */
  readonly held: boolean;
}

export const situationOf = (projection: WorkflowActionProjection | undefined): NotesSituation => ({
  specEnded: projection?.position.kind === 'terminal',
  held: checkoutBusyOf(projection) !== undefined,
});

/**
 * What happens next with a note: it waits for the owner (to decide it, to start the agent of the
 * decision or to answer that agent), or the owner looks at it because it is new or came back;
 * the owner's decision is still to be carried out, by a step, by automation or, once the agent that
 * works now has finished, by an agent the owner starts; an agent of its Task works with it, or no agent of the Task
 * it waits for has started since the note was given to it; it is postponed; an ended Specification left it open; or it is
 * closed (done, outside this Specification, rejected).
 */
export function noteNext({ state }: AgentNoteEntry, { specEnded, held }: NotesSituation): NoteNext {
  if (state.status !== 'open') {
    return state.status;
  }

  if (specEnded) {
    return 'left-open';
  }

  if (
    state.attention?.reason === 'decision-not-carried-out' &&
    ownerMoveOf(state.decision?.carrier, held, decidingHeld(state.decision, held)) === 'wait'
  ) {
    return 'executing';
  }

  if (state.attention) {
    return state.attention.kind === 'decide'
      ? 'decide'
      : state.attention.reason === 'new'
        ? 'new'
        : 'came-back';
  }

  if (state.plan) {
    return state.plan.tasks.some((task) => task.inWork && !task.handled) ? 'working' : 'waiting';
  }

  if (state.postponed) {
    return 'postponed';
  }

  // Only a decision is carried out by a step. Any other note needs the owner until the Specification
  // ends, which the caller may not have read yet.
  return state.decision ? 'executing' : 'left-open';
}

/** Whether the note is given to Tasks: an agent of one works with it, or it waits for one. */
export const inTasks = (next: NoteNext): boolean => next === 'working' || next === 'waiting';

/** The narrowest view that lists the note. */
export function viewOf(entry: AgentNoteEntry, situation: NotesSituation): NotesView {
  switch (noteNext(entry, situation)) {
    case 'decide':
    case 'came-back':
    case 'new':
      return 'attention';
    case 'executing':
    case 'working':
    case 'waiting':
    case 'postponed':
      return 'planned';
    default:
      return 'all';
  }
}

export function viewCounts(
  entries: readonly AgentNoteEntry[],
  situation: NotesSituation,
): Readonly<Record<NotesView, number>> {
  const of = (view: NotesView) =>
    entries.filter((entry) => viewOf(entry, situation) === view).length;

  return { attention: of('attention'), planned: of('planned'), all: entries.length };
}

/** The titled groups of the list: by what happens next, except that All joins them by view. */
export type NoteGroupId = NoteNext | 'attention' | 'planned';

export interface NoteGroup {
  readonly id: NoteGroupId;
  readonly entries: readonly AgentNoteEntry[];
}

/**
 * The list in its groups, empty ones left out. A search looks through every note's title, whatever
 * the view is.
 */
export function groupNotes(
  entries: readonly AgentNoteEntry[],
  view: NotesView,
  { term = '', ...situation }: NotesSituation & { readonly term?: string },
): readonly NoteGroup[] {
  const wanted = term.trim().toLocaleLowerCase();
  const every = wanted !== '' || view === 'all';
  const groups = new Map<NoteGroupId, AgentNoteEntry[]>();
  for (const entry of orderNotes(entries, situation)) {
    const inView = viewOf(entry, situation);
    if (
      wanted !== ''
        ? !entry.note.title.toLocaleLowerCase().includes(wanted)
        : !every && inView !== view
    ) {
      continue;
    }

    const id = every && inView !== 'all' ? inView : noteNext(entry, situation);
    groups.set(id, [...(groups.get(id) ?? []), entry]);
  }

  return [...groups].map(([id, members]) => ({ id, entries: members }));
}

/**
 * The note was changed in two places (P5) and needs the owner for it, or their outcomes disagree: it
 * reads open until a change joins them. A fork whose heads closed it alike, or planned it alike, keeps
 * that outcome and is no conflict.
 */
export function isConflict(entry: AgentNoteEntry): boolean {
  const { attention, diverged, status } = entry.state;

  return (
    diverged !== undefined &&
    status === 'open' &&
    (attention?.reason === 'conflict' || diverged.heads.some((head) => head.status !== 'open'))
  );
}

/**
 * The resolve or reject that decided the note's stored status, when one did: the Resolution of a
 * done or rejected note, and the earlier resolution of a note open again because its Task went away.
 */
export function closingEvent(entry: AgentNoteEntry): AgentNoteEvent | undefined {
  const { statusEventId } = entry.state;
  const event = entry.events.find((candidate) => candidate.id === statusEventId);

  return event && (event.change.kind === 'resolve' || event.change.kind === 'reject')
    ? event
    : undefined;
}

/** The Task that closed a note: the one its resolution names, else the one whose agent resolved it. */
export function closingTask(
  event: AgentNoteEvent,
): { readonly taskId: string; readonly taskTitle?: string } | undefined {
  const { change, author } = event;
  if (change.kind === 'resolve' && change.taskId !== undefined) {
    return {
      taskId: change.taskId,
      ...(change.taskTitle !== undefined ? { taskTitle: change.taskTitle } : {}),
    };
  }

  return author.kind === 'attempt' && author.taskId !== undefined
    ? { taskId: author.taskId }
    : undefined;
}

/**
 * The one order of every list: by what happens next, the owner's part first. Decision requests are
 * oldest first (#328 S2); the others follow the date their row shows, the latest recorded first.
 */
export function orderNotes(
  entries: readonly AgentNoteEntry[],
  situation: NotesSituation,
): AgentNoteEntry[] {
  return [...entries].sort((a, b) => {
    const next = noteNext(a, situation);
    const byNext = NEXT.indexOf(next) - NEXT.indexOf(noteNext(b, situation));
    if (byNext !== 0) {
      return byNext;
    }

    return next === 'decide' || next === 'executing'
      ? escalatedAt(a).localeCompare(escalatedAt(b))
      : b.note.createdAt.localeCompare(a.note.createdAt);
  });
}

/** The Overview preview: at most three, in the list's order. */
export function previewNotes(
  entries: readonly AgentNoteEntry[],
  situation: NotesSituation,
): AgentNoteEntry[] {
  return orderNotes(entries, situation).slice(0, 3);
}
