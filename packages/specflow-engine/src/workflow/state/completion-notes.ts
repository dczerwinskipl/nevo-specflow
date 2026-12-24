import type { AgentNoteEntry, AgentNoteEvent } from '@nevo/specflow-contracts/documents';

import { WorkflowError } from '../errors';
import { eventsByNote, foldAgentNote, isDecisionRequest, type AgentNoteTasks } from './note-fold';
import type { AgentNoteFiles } from './store';

/**
 * The notes a completion of the Specification waits for: open decision requests
 * (`decision-requests.ts`), always, and every other open note nobody accounted for, unless the
 * workflow allows it (`openNotesAtCompletion`). A note given to a Task that still works waits for that
 * Task, not for the completion. Closed notes and notes outside the Specification never hold it. Pure.
 */

/** Whether a change closes its note whatever the Tasks do, when it is the last one. */
function closes({ change }: AgentNoteEvent): boolean {
  return (
    change.kind === 'reject' ||
    (change.kind === 'resolve' && change.taskId === undefined) ||
    (change.kind === 'postpone' && change.until === 'outside')
  );
}

/**
 * Whether a completion may wait for a note with these events (its own, all of them): what the narrow
 * read selects by. Closed for certain is only a note with one last event that closes it and no plan in
 * its history (an agent's resolution may be the part of one Task). A decision request is always
 * selected: a settled one still says that its escalated Task was answered.
 */
export function mayHoldCompletion(events: readonly AgentNoteEvent[]): boolean {
  const named = new Set(events.flatMap((event) => [event.previous, ...(event.supersedes ?? [])]));
  const heads = events.filter((event) => !named.has(event.id));

  return (
    heads.length !== 1 ||
    !closes(heads[0]!) ||
    events.some((event) => event.change.kind === 'plan') ||
    isDecisionRequest(events)
  );
}

/**
 * The notes of `files` a completion may wait for, folded with `tasks` (the Tasks of the state the
 * check is about). Oldest first.
 */
export function completionEntriesOf(
  files: AgentNoteFiles,
  tasks: AgentNoteTasks,
): readonly AgentNoteEntry[] {
  const grouped = eventsByNote(files.events);

  return files.notes.flatMap((note) => {
    const own = grouped.get(note.id) ?? [];

    return mayHoldCompletion(own) ? [foldAgentNote(note, own, tasks)] : [];
  });
}

/**
 * Refuse notes read for the completion guard when events of a note that may hold it name a file that
 * is missing (`WORKFLOW_STATE_CORRUPT`): the note cannot be folded, so the guard fails closed, as for
 * a note that does not read back. Read-only projections (attention) do not call this: they leave such
 * an event out.
 */
export function assertCompletionNotesWhole(files: AgentNoteFiles): void {
  const noteIds = new Set(files.notes.map((note) => note.id));
  const orphan = [...eventsByNote(files.events)].find(
    ([noteId, events]) => !noteIds.has(noteId) && mayHoldCompletion(events),
  );
  if (orphan !== undefined) {
    const [noteId, events] = orphan;

    throw new WorkflowError(
      'WORKFLOW_STATE_CORRUPT',
      `The event "${events[0]!.id}" names the agent note "${noteId}", whose file is missing; the Specification cannot complete until the note is restored or the event removed. Nothing was changed.`,
    );
  }
}

/** An open note a completion waits for. */
export interface OpenNote {
  readonly noteId: string;
  readonly title: string;
}

/**
 * The open notes of folded entries nobody accounted for, oldest first: postponed ones too. Decision
 * requests are not among them (`openDecisionsOf`).
 */
export const openNotesOf = (entries: readonly AgentNoteEntry[]): OpenNote[] =>
  entries.flatMap(({ note, state }) =>
    state.status === 'open' && state.decision === undefined && state.plan === undefined
      ? [{ noteId: note.id, title: note.title }]
      : [],
  );

/** At most this many open notes are named in a refusal's message (all are in `openNotes`). */
const NAMED_IN_MESSAGE = 5;

/**
 * `WORKFLOW_NOTES_OPEN`: a Specification transition to `terminal completed` refused while notes
 * nobody accounted for are open; `openNotes` names every one of them.
 */
export class NotesOpenError extends WorkflowError {
  readonly openNotes: readonly OpenNote[];

  constructor(open: readonly OpenNote[]) {
    const named = open
      .slice(0, NAMED_IN_MESSAGE)
      .map((note) => `"${note.title}"`)
      .join(', ');
    const more =
      open.length > NAMED_IN_MESSAGE ? ` and ${String(open.length - NAMED_IN_MESSAGE)} more` : '';
    super(
      'WORKFLOW_NOTES_OPEN',
      `The Specification cannot complete while notes are open and unaccounted for: ${named}${more}. Resolve or reject each one; the owner can also give it to a Task or postpone it outside the Specification.`,
    );
    this.openNotes = open;
  }
}
