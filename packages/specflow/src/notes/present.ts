import {
  isSessionNoteSource,
  type AgentNote,
  type AgentNoteEvent,
  type AgentNoteRef,
} from '@nevo/specflow-contracts/documents';
import type { AgentNoteEntry, AgentNoteState } from '@nevo/specflow-contracts/notes';

const targetText = (target: { readonly taskId?: string }): string =>
  target.taskId === undefined ? 'Specification' : `Task ${target.taskId}`;

const FALLBACK_WORDS = {
  'task-removed': 'is no longer registered',
  'task-cancelled': 'is cancelled',
  'task-finished': 'finished',
} as const;

/**
 * What an open note is about: its effective target, and for a note that fell back to the
 * Specification the Task it was recorded about and why (ADR 0032).
 */
function aboutText(state: AgentNoteState): string {
  const fallback = state.fallback;
  if (fallback === undefined) {
    return targetText(state.target);
  }

  const task =
    fallback.taskTitle !== undefined
      ? `Task ${fallback.taskId} "${fallback.taskTitle}"`
      : `Task ${fallback.taskId}`;

  return `Specification (it was about ${task}, which ${FALLBACK_WORDS[fallback.reason]})`;
}

const sourceOf = ({ source }: AgentNote): string =>
  isSessionNoteSource(source)
    ? `Session ${source.sessionId} (a conversation outside a workflow step)`
    : `${source.taskId !== undefined ? `Task ${source.taskId}, ` : ''}step ${source.step} attempt ${String(source.attempt)}`;

const refText = (ref: AgentNoteRef): string =>
  `${ref.path}${ref.line !== undefined ? `:${String(ref.line)}` : ''}${ref.endLine !== undefined ? `-${String(ref.endLine)}` : ''}`;

const authorOf = ({ author }: AgentNoteEvent): string => {
  switch (author.kind) {
    case 'owner':
      return `the owner (${author.actorId})`;
    case 'session':
      return `Session ${author.sessionId}`;
    case 'attempt':
      return `${author.taskId !== undefined ? `Task ${author.taskId}, ` : ''}step ${author.step} attempt ${String(author.attempt)}`;
  }
};

/** Why an open note needs handling again, or `undefined`. */
function attentionOf(state: AgentNoteState): string | undefined {
  if (state.reopened !== undefined) {
    const { taskId, taskTitle } = state.reopened;
    const task = taskTitle !== undefined ? `Task ${taskId} "${taskTitle}"` : `Task ${taskId}`;

    return `it was resolved with ${task}, which is ${
      state.reopened.reason === 'task-removed' ? 'no longer registered' : 'cancelled'
    }; it needs handling again`;
  }

  if (state.diverged !== undefined && state.status === 'open' && state.storedStatus === 'open') {
    const statuses = new Set(state.diverged.heads.map((head) => head.status));

    return statuses.size > 1 ? 'it was changed in two places with different outcomes' : undefined;
  }

  return undefined;
}

/** The status, with why an effectively open note reads open. */
function statusText(state: AgentNoteState): string {
  const why = attentionOf(state);

  return why === undefined ? state.status : `${state.status} (${why})`;
}

/** One line of a change in a note's history. */
function eventLine(event: AgentNoteEvent): string {
  const change = event.change;
  const what =
    change.kind === 'resolve'
      ? `resolved as ${change.resolution}${
          change.taskId !== undefined
            ? ` (Task ${change.taskId}${change.taskTitle !== undefined ? ` "${change.taskTitle}"` : ''})`
            : ''
        }`
      : change.kind === 'reject'
        ? 'rejected'
        : change.kind === 'reopen'
          ? 'reopened'
          : `moved to ${targetText(change.targetTaskId === null ? {} : { taskId: change.targetTaskId })}`;
  const refs =
    (change.kind === 'resolve' || change.kind === 'reject') && change.refs !== undefined
      ? ` [${change.refs.map(refText).join(', ')}]`
      : '';
  const reason = change.reason !== undefined ? `: ${change.reason}` : '';

  return `- ${event.at} ${event.id} ${what} by ${authorOf(event)}${reason}${refs}`;
}

/** One line per note of `notes list`. */
export function noteListLines(entries: readonly AgentNoteEntry[]): string[] {
  return entries.length === 0
    ? ['No agent notes.']
    : entries.map(
        ({ note, state }) =>
          `${note.id}  ${statusText(state)}  ${note.kind}  ${note.title}  (about ${aboutText(state)}; from ${sourceOf(note)}; ${note.createdAt}${state.diverged !== undefined ? '; changed in two places, see notes read' : ''})`,
      );
}

/** The whole note for `notes read`: the observation, its state and its history. */
export function noteLines({ note, state, events }: AgentNoteEntry): string[] {
  const decided = events.find((event) => event.id === state.statusEventId);

  return [
    `Note: ${note.id}`,
    `Kind: ${note.kind}`,
    `Title: ${note.title}`,
    `Status: ${statusText(state)}`,
    ...(decided !== undefined && state.storedStatus !== 'open'
      ? [eventLine(decided).replace(/^- /u, 'Handled: ')]
      : []),
    `About: ${aboutText(state)}`,
    `From: ${sourceOf(note)}`,
    `Created: ${note.createdAt}`,
    ...note.refs.map((ref) => `Ref: ${refText(ref)}`),
    '',
    note.body,
    ...(events.length > 0 ? ['', 'History:', ...events.map(eventLine)] : []),
    ...(state.diverged !== undefined
      ? [
          '',
          `Changed in two places (merged checkouts): ${state.diverged.heads
            .map((head) => `${head.eventId} ${head.status} about ${targetText(head.target)}`)
            .join('; ')}. The next change joins them.`,
        ]
      : []),
  ];
}

/** What a note change answered. */
export function noteChangeLines(result: {
  readonly kind: 'recorded' | 'replayed';
  readonly noteId: string;
  readonly eventId: string;
  readonly state: AgentNoteState;
}): string[] {
  const status = `Status: ${statusText(result.state)}; about ${targetText(result.state.target)}.`;
  if (result.kind === 'replayed' && result.state.revision !== result.eventId) {
    // The same request (same content) matched a change recorded earlier; the note changed since.
    return [
      `This command matched an earlier change ${result.eventId} of agent note ${result.noteId} and changed nothing: the note changed since.`,
      status,
      'To make this change now, run the command again with a different reason.',
    ];
  }

  return [
    `${result.kind === 'replayed' ? 'Already recorded' : 'Recorded'} change ${result.eventId} of agent note ${result.noteId}.`,
    status,
  ];
}
