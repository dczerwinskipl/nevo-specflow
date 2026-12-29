import {
  isOwnerNoteSource,
  isSessionNoteSource,
  type AgentNote,
  type AgentNoteEvent,
  type AgentNoteRef,
  type DecisionCarrier,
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
  isOwnerNoteSource(source)
    ? `the owner (${source.actorId})`
    : isSessionNoteSource(source)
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

const REOPENED_WORDS = {
  'task-removed': 'is no longer registered',
  'task-cancelled': 'is cancelled',
  'task-finished': 'ended without saying what happened to it',
} as const;

/**
 * The Tasks a note is given to and how far each one is with it, or how the owner postponed it. Given
 * is not done: only a resolution closes the note.
 */
function planText(state: AgentNoteState): string | undefined {
  if (state.plan !== undefined) {
    return `given to ${state.plan.tasks
      .map(
        (task) =>
          `Task ${task.taskId} "${task.taskTitle}" (${
            task.handled ? 'its part is done' : task.inWork ? 'in its work' : 'not started on'
          })`,
      )
      .join(', ')}`;
  }

  return state.postponed?.until === 'later'
    ? state.postponed.due
      ? 'postponed until now: no Task has work left'
      : 'postponed by the owner for later; leave it'
    : undefined;
}

/** Why an open note needs handling again, or `undefined`. */
function attentionOf(state: AgentNoteState): string | undefined {
  if (state.reopened !== undefined) {
    const { taskId, taskTitle } = state.reopened;
    const task = taskTitle !== undefined ? `Task ${taskId} "${taskTitle}"` : `Task ${taskId}`;

    return `it was resolved with ${task}, which ${
      REOPENED_WORDS[state.reopened.reason]
    }; it needs handling again`;
  }

  if (state.declined !== undefined) {
    const { taskId, taskTitle, reason } = state.declined;

    return `Task ${taskId}${taskTitle !== undefined ? ` "${taskTitle}"` : ''} did not do it: ${reason}`;
  }

  if (state.diverged !== undefined && state.status === 'open' && state.storedStatus === 'open') {
    const statuses = new Set(state.diverged.heads.map((head) => head.status));

    return statuses.size > 1 ? 'it was changed in two places with different outcomes' : undefined;
  }

  return undefined;
}

const PHASE_WORDS = {
  'awaiting-owner': 'decision request, waits for the owner',
  'awaiting-execution': 'decision request, decided, not carried out yet',
} as const;

/** The status, with why an effectively open note reads open and a decision request's phase. */
function statusText(state: AgentNoteState): string {
  const why = attentionOf(state);
  const plan = planText(state);
  const phase = state.decision?.phase;
  const notes = [
    ...(phase !== undefined ? [PHASE_WORDS[phase]] : []),
    ...(phase === undefined && state.decision !== undefined ? ['decision request'] : []),
    ...(why !== undefined ? [why] : []),
    ...(plan !== undefined ? [plan] : []),
  ];

  if (state.status === 'outside') {
    return 'outside this Specification';
  }

  return notes.length === 0 ? state.status : `${state.status} (${notes.join('; ')})`;
}

const OWNER_CARRIES = {
  'automation-off': 'the owner: automation is off',
  'automation-paused': 'the owner: automation is paused',
  'automation-unreadable': 'the owner: what automation saved cannot be read',
  'not-carried-out': 'the owner: the agent that started on it ended without doing it',
  'no-agent': 'the owner: no agent could be started for it',
  'awaiting-confirmation': 'nobody yet: the result of a step is not confirmed or rejected yet',
  'person-working': 'nobody yet: a person works on the step',
  'no-step': 'no workflow step: an agent started for it, or the owner',
} as const;

/** Who carries a decision out, for a person. */
export function carrierText(carrier: DecisionCarrier): string {
  switch (carrier.kind) {
    case 'step':
      return `the agent of the step ${carrier.step} "${carrier.title}"`;
    case 'automation':
      return 'an agent that automation starts';
    case 'session':
      return `an agent at work in Session ${carrier.sessionId}${
        carrier.state === 'asks' ? ", which waits for the owner's answer" : ''
      }`;
    case 'owner':
      return `${OWNER_CARRIES[carrier.reason]}${
        carrier.title !== undefined ? ` ("${carrier.title}")` : ''
      }`;
  }
}

/** What `notes read` says of a decision request: the escalation, the decision and how to act. */
function decisionLines(state: AgentNoteState): string[] {
  const decision = state.decision;
  if (decision === undefined) {
    return [];
  }

  const recommended = decision.escalation?.recommendedReturn;
  const recommendation = decision.escalation?.recommendation;
  const current = decision.current;

  return [
    ...(decision.escalation !== undefined
      ? [
          `Request: ${decision.escalation.eventId}${
            decision.escalation.givenBack ? ' (an agent gave the decision back)' : ''
          }`,
          `To decide: ${decision.escalation.reason}`,
        ]
      : []),
    ...(recommendation !== undefined
      ? [
          recommendation === 'none'
            ? 'The agent recommends nothing.'
            : `The agent recommends: ${recommendation.text} Why: ${recommendation.reason}`,
        ]
      : []),
    ...(recommended !== undefined
      ? [
          `Recommended return: ${recommended.step}${recommended.title !== undefined ? ` "${recommended.title}"` : ''}`,
        ]
      : []),
    ...(current !== undefined
      ? [
          `Decision: ${current.eventId} (${current.at}), ${
            current.route.kind === 'return'
              ? `returned to ${current.route.step}${current.route.title !== undefined ? ` "${current.route.title}"` : ''}`
              : 'in place'
          }`,
          `Instruction: ${current.instruction}`,
          ...(decision.carrier !== undefined
            ? [`Carried out by: ${carrierText(decision.carrier)}`]
            : []),
        ]
      : []),
    ...(decision.conflict !== undefined
      ? [
          `Conflicting decisions (merged checkouts): ${decision.conflict.decisions.join(', ')}. Neither applies; decide again.`,
        ]
      : []),
  ];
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
          : change.kind === 'escalate'
            ? `escalated to the owner${change.recommendedReturn !== undefined ? ` (recommended return: ${change.recommendedReturn})` : ''}`
            : change.kind === 'decide'
              ? `decided ${change.route.kind === 'return' ? `with a return to ${change.route.step}` : 'in place'}`
              : change.kind === 'plan'
                ? `given to ${change.taskIds
                    .map((id, index) => `Task ${id} "${change.taskTitles[index] ?? id}"`)
                    .join(', ')}`
                : change.kind === 'postpone'
                  ? change.until === 'later'
                    ? 'postponed for later in this Specification'
                    : 'put outside this Specification'
                  : `moved to ${targetText(change.targetTaskId === null ? {} : { taskId: change.targetTaskId })}`;
  const refs =
    (change.kind === 'resolve' || change.kind === 'reject') && change.refs !== undefined
      ? ` [${change.refs.map(refText).join(', ')}]`
      : '';
  const reason =
    change.kind === 'decide'
      ? `: ${change.instruction}`
      : change.reason !== undefined
        ? `: ${change.reason}`
        : '';
  const carried =
    change.kind === 'resolve' && change.decision !== undefined
      ? ` (carrying out decision ${change.decision})`
      : '';

  return `- ${event.at} ${event.id} ${what}${carried} by ${authorOf(event)}${reason}${refs}`;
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
    ...decisionLines(state),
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
