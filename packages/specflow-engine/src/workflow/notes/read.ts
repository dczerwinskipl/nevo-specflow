import type { AgentNoteStatus } from '@nevo/specflow-contracts/documents';
import type { AgentNoteCounts, AgentNoteEntry } from '@nevo/specflow-contracts/documents';

import { WorkflowError } from '../errors';
import type { WorkflowDependencies } from '../operations/loaded-execution';
import type { CompletionNotes } from '../state/completion-notes';
import { assertNoteReadable } from '../state/note-files';
import type { ExecutionSnapshot, UnreadableNoteFile, WorkflowStore } from '../state/store';
import { attentionContextOf, withAttention } from './attention';
import { eventsByNote, foldAgentNote, needsTaskStatuses, noteTasksOf } from '../state/note-fold';

/**
 * Which notes a list returns: by effective status (default all), and about one Task
 * (`targetTaskId`) or about the whole Specification only (`scope: 'specification'`), never both.
 * The target is the note's effective one (its latest retarget, else its own; the whole
 * Specification for an open note whose Task was removed, cancelled or finished, ADR 0032).
 */
export interface AgentNoteFilter {
  readonly status?: AgentNoteStatus | 'all';
  readonly targetTaskId?: string;
  readonly scope?: 'specification';
  /**
   * Decision requests only (#328 S2): open ones in a phase (`awaiting-owner`,
   * `awaiting-execution`), or every decision request in any status (`any`).
   */
  readonly decision?: 'awaiting-owner' | 'awaiting-execution' | 'any';
  /**
   * Open notes that need the owner's attention (`noteAttention`), or the open ones that do not. An
   * ended Specification has neither: what it left open is not planned.
   */
  readonly view?: 'attention' | 'planned';
}

/** A list read: the matching notes, oldest first, and the counts of the whole Specification. */
export interface AgentNoteList {
  readonly notes: readonly AgentNoteEntry[];
  readonly counts: AgentNoteCounts;
  /** The note files that do not read back, whatever the filter: their notes are in no list or count. */
  readonly unreadable: readonly UnreadableNoteFile[];
}

/**
 * Every note of a Specification with its state and history, oldest first. The execution snapshot is
 * read (for the Tasks a derived reopen or a target fallback needs) only when a note has a resolution
 * naming a Task or is about a Task, so a read of Specification-level notes stays apart from the
 * workflow state (#333). `snapshot` reuses one the caller read already.
 */
export async function readAgentNoteEntries(
  store: Pick<WorkflowStore, 'read' | 'readNotes'>,
  specId: string,
  snapshot?: ExecutionSnapshot,
): Promise<readonly AgentNoteEntry[]> {
  return (await readAgentNotes(store, specId, snapshot)).entries;
}

/** {@link readAgentNoteEntries} with the note files that do not read back. */
export async function readAgentNotes(
  store: Pick<WorkflowStore, 'read' | 'readNotes'>,
  specId: string,
  snapshot?: ExecutionSnapshot,
): Promise<CompletionNotes> {
  const { notes, events, unreadable } = await store.readNotes(specId);
  const grouped = eventsByNote(events);
  const tasks = notes.some((note) => needsTaskStatuses(note, grouped.get(note.id) ?? []))
    ? noteTasksOf(snapshot ?? (await store.read(specId)))
    : undefined;

  return {
    entries: notes.map((note) => foldAgentNote(note, grouped.get(note.id) ?? [], tasks)),
    unreadable,
  };
}

/** What the note reads need of the workflow. */
type AgentNoteReader = Pick<
  WorkflowDependencies,
  'store' | 'serialize' | 'catalogue' | 'decisionAutomation'
>;

/**
 * {@link readAgentNoteEntries} with each open note's attention, from one snapshot. A workflow state
 * that does not read back never fails the notes that do not depend on it (#333): their attention is
 * then judged without it.
 */
async function entriesWithAttention(
  dependencies: AgentNoteReader,
  specId: string,
): Promise<CompletionNotes & { readonly ended: boolean }> {
  const { store } = dependencies;
  const files = await store.readNotes(specId);
  const grouped = eventsByNote(files.events);
  const eventsOf = (id: string) => grouped.get(id) ?? [];
  const needsTasks = files.notes.some((note) => needsTaskStatuses(note, eventsOf(note.id)));
  const snapshot =
    files.notes.length === 0
      ? undefined
      : await store.read(specId).catch((error: unknown) => {
          if (
            needsTasks ||
            !(error instanceof WorkflowError) ||
            error.code !== 'WORKFLOW_STATE_CORRUPT'
          ) {
            throw error;
          }

          return undefined;
        });
  const tasks = needsTasks && snapshot !== undefined ? noteTasksOf(snapshot) : undefined;
  const context = await attentionContextOf(dependencies, snapshot);

  return {
    entries: files.notes.map((note) =>
      withAttention(foldAgentNote(note, eventsOf(note.id), tasks), context),
    ),
    unreadable: files.unreadable,
    ended: context.ended,
  };
}

function invalidFilter(): never {
  throw new WorkflowError(
    'WORKFLOW_INPUT_INVALID',
    'Name either a target Task or the whole Specification, not both.',
  );
}

/** The view an open note is in; none once the Specification ended. */
const viewOf = (entry: AgentNoteEntry, ended: boolean): AgentNoteFilter['view'] =>
  ended || entry.state.status !== 'open'
    ? undefined
    : entry.state.attention !== undefined
      ? 'attention'
      : 'planned';

/** Whether a note is about a Task: its target, or one of several the owner gave it to with a part left. */
const isAboutTask = ({ state }: AgentNoteEntry, taskId: string): boolean =>
  state.target.taskId === taskId ||
  (state.plan?.tasks.some((task) => task.taskId === taskId && !task.handled) ?? false);

/** Whether an entry matches a filter (effective status, view, target and decision phase). */
function matchesAgentNoteFilter(
  entry: AgentNoteEntry,
  filter: AgentNoteFilter,
  ended: boolean,
): boolean {
  const status = filter.status ?? 'all';
  const decision = entry.state.decision;

  return (
    (status === 'all' || entry.state.status === status) &&
    (filter.view === undefined || viewOf(entry, ended) === filter.view) &&
    (filter.decision === undefined ||
      (decision !== undefined &&
        (filter.decision === 'any' || decision.phase === filter.decision))) &&
    (filter.targetTaskId === undefined || isAboutTask(entry, filter.targetTaskId)) &&
    (filter.scope === undefined || entry.state.target.taskId === undefined)
  );
}

/**
 * A Specification's agent notes (ADR 0031, lifecycle ADR 0032), oldest first, all of them (merged
 * checkouts may hold more than an add admits), filtered by effective status and target, with the
 * counts of every note by effective status. Each entry says whether it needs the owner's attention
 * (`noteAttention`).
 */
export function listAgentNotes(
  dependencies: AgentNoteReader,
  specId: string,
  filter: AgentNoteFilter = {},
): Promise<AgentNoteList> {
  if (filter.targetTaskId !== undefined && filter.scope !== undefined) {
    invalidFilter();
  }

  return dependencies.serialize(async () => {
    const { entries, unreadable, ended } = await entriesWithAttention(dependencies, specId);
    const counts = { open: 0, done: 0, rejected: 0, outside: 0, attention: 0, planned: 0 };
    const decisions = { awaitingOwner: 0, awaitingExecution: 0 };
    for (const entry of entries) {
      counts[entry.state.status] += 1;
      const view = viewOf(entry, ended);
      if (view !== undefined) {
        counts[view] += 1;
      }

      const phase = entry.state.decision?.phase;
      if (phase === 'awaiting-owner') {
        decisions.awaitingOwner += 1;
      } else if (phase === 'awaiting-execution') {
        decisions.awaitingExecution += 1;
      }
    }

    return {
      notes: entries.filter((entry) => matchesAgentNoteFilter(entry, filter, ended)),
      counts: { ...counts, decisions },
      unreadable,
    };
  });
}

/**
 * One agent note of a Specification with its state and history; `WORKFLOW_SUBJECT_NOT_FOUND` when it
 * has none of that id.
 */
export async function readAgentNote(
  dependencies: AgentNoteReader,
  specId: string,
  noteId: string,
): Promise<AgentNoteEntry> {
  const { notes, unreadable } = await listAgentNotes(dependencies, specId);
  assertNoteReadable({ unreadable }, noteId);
  const entry = notes.find((candidate) => candidate.note.id === noteId);
  if (entry === undefined) {
    throw new WorkflowError(
      'WORKFLOW_SUBJECT_NOT_FOUND',
      `The Specification has no agent note "${noteId.slice(0, 80)}".`,
    );
  }

  return entry;
}
