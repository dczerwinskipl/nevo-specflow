import type { AgentNoteEntry } from '@nevo/specflow-contracts/documents';

import { WorkflowError } from '../errors';

/**
 * What the agents of a Task have to say about the notes given to it, before one of them completes the
 * Task: done and how (`notes resolve`), or not done and why (`notes edit --specification`, `notes
 * reopen`). A Task's end never closes a note, so without this check a note would come back to the
 * owner with nobody having said anything about it.
 *
 * Asked of an agent when it submits its finish (`proposeAgentFinish`), while its Turn can still
 * answer: never of a person, and never again when the accepted proposal is finalized or confirmed.
 */

/** The open notes given to a Task that it has not stated the outcome of. */
export interface UnaccountedNotes {
  /** An agent attempt started after they were given to the Task: its finish has to account for them. */
  readonly inWork: readonly AgentNoteEntry[];
  /** Given to it later than that: nobody is asked, and they come back to the owner if left. */
  readonly later: readonly AgentNoteEntry[];
}

export function unaccountedNotes(
  entries: readonly AgentNoteEntry[],
  taskId: string,
): UnaccountedNotes {
  const given = (inWork: boolean) =>
    entries.filter(({ state }) =>
      state.plan?.tasks.some(
        (task) => task.taskId === taskId && !task.handled && (task.inWork === true) === inWork,
      ),
    );

  return { inWork: given(true), later: given(false) };
}

/** At most this many notes are named with their commands; the message says how to list the rest. */
const NAMED_IN_MESSAGE = 20;

/** Lists every open note given to a Task. */
export const taskNotesCommand = (specId: string, taskId: string): string =>
  `nevo-specflow notes list ${specId} --status open --target-task ${taskId}`;

/** A note with the exact command of each answer. */
function answersOf(specId: string, { note, state }: AgentNoteEntry): string[] {
  const id = `${specId} ${note.id}`;
  const decision = state.decision?.current?.eventId;
  // A question the owner resolved into the Task without deciding it: the agent of the Task decides.
  const how =
    state.decision !== undefined && decision === undefined
      ? 'what you decided, and why'
      : 'what you did';
  // A note a resolution gave to the Task, a decision request included, leaves it by reopening.
  const back =
    state.plan?.by === 'resolution' ? `notes reopen ${id}` : `notes edit ${id} --specification`;

  return [
    `- ${note.id} "${note.title}"`,
    `  done: nevo-specflow notes resolve ${id} --as implemented${decision !== undefined ? ` --decision ${decision}` : ''} --reason "<${how}>" (or --as already-addressed)`,
    `  not done: nevo-specflow ${back} --reason "<why>"`,
  ];
}

function answerLines(specId: string, taskId: string, notes: readonly AgentNoteEntry[]): string[] {
  const more = notes.length - NAMED_IN_MESSAGE;

  return [
    ...notes.slice(0, NAMED_IN_MESSAGE).flatMap((entry) => answersOf(specId, entry)),
    ...(more > 0
      ? [`- and ${String(more)} more: list them with ${taskNotesCommand(specId, taskId)}`]
      : []),
  ];
}

/** Refuse a finish that completes the Task while notes in its work have no statement. */
export function assertNotesAccounted(
  specId: string,
  taskId: string,
  { inWork }: UnaccountedNotes,
): void {
  if (inWork.length > 0) {
    throw new WorkflowError(
      'WORKFLOW_NOTES_UNACCOUNTED',
      [
        `This result completes Task ${taskId}, and nothing says what happened to ${inWork.length === 1 ? 'a note' : `${String(inWork.length)} notes`} given to it. Say for each one whether it is done, then finish again:`,
        ...answerLines(specId, taskId, inWork),
      ].join('\n'),
    );
  }
}

/** What an accepted finish tells the agent about the notes left open; `undefined` when there are none. */
export function unaccountedNotesMessage(
  specId: string,
  taskId: string,
  notes: UnaccountedNotes,
  completes: boolean,
): string | undefined {
  const left = [...notes.inWork, ...notes.later];
  if (left.length === 0) {
    return undefined;
  }

  const lead = completes
    ? `Given to Task ${taskId} after this attempt started, so this finish does not wait for them. They go back to the owner unless you say what happened to them before you stop:`
    : `Open notes given to Task ${taskId}. The finish that completes the Task has to say for each one whether it is done:`;

  return [lead, ...answerLines(specId, taskId, left)].join('\n');
}
