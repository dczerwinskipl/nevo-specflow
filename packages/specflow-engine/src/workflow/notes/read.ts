import type { AgentNoteStatus } from '@nevo/specflow-contracts/documents';
import type { AgentNoteCounts, AgentNoteEntry } from '@nevo/specflow-contracts/documents';

import { WorkflowError } from '../errors';
import type { WorkflowDependencies } from '../operations/loaded-execution';
import { taskPosition, type ExecutionTask } from '../state/model';
import type { ExecutionSnapshot, WorkflowStore } from '../state/store';
import { eventsByNote, foldAgentNote, needsTaskStatuses, type AgentNoteTasks } from './state';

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
}

/** A list read: the matching notes, oldest first, and the counts of the whole Specification. */
export interface AgentNoteList {
  readonly notes: readonly AgentNoteEntry[];
  readonly counts: AgentNoteCounts;
}

/**
 * The registered Tasks of a snapshot with their status, title and whether their run ended. `planned`
 * replaces them with the Tasks as a planned change leaves them (a finish's cancelled drafts, its
 * own Task's ended run), so a check judges the notes in the state after the change.
 */
export function noteTasksOf(
  snapshot: ExecutionSnapshot,
  planned: readonly ExecutionTask[] = [],
): AgentNoteTasks {
  const manifests = new Map(snapshot.manifests.map((entry) => [entry.value.id, entry.value]));
  const ended = new Set(
    snapshot.runs
      .filter((entry) => entry.value.run.position.state === 'terminal')
      .map((entry) => entry.value.taskId),
  );
  const tasks = new Map(
    (snapshot.index?.value.tasks ?? []).flatMap(({ id }) => {
      const manifest = manifests.get(id);

      return manifest === undefined
        ? []
        : [
            [
              id,
              { status: manifest.status, title: manifest.title, finished: ended.has(id) },
            ] as const,
          ];
    }),
  );
  for (const task of planned) {
    tasks.set(task.taskId, {
      status: task.status,
      title: task.title,
      finished: taskPosition(task).state === 'terminal',
    });
  }

  return tasks;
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
  const { notes, events } = await store.readNotes(specId);
  const grouped = eventsByNote(events);
  const tasks = notes.some((note) => needsTaskStatuses(note, grouped.get(note.id) ?? []))
    ? noteTasksOf(snapshot ?? (await store.read(specId)))
    : undefined;

  return notes.map((note) => foldAgentNote(note, grouped.get(note.id) ?? [], tasks));
}

function invalidFilter(): never {
  throw new WorkflowError(
    'WORKFLOW_INPUT_INVALID',
    'Name either a target Task or the whole Specification, not both.',
  );
}

/** Whether an entry matches a filter (effective status and target). */
export function matchesAgentNoteFilter(entry: AgentNoteEntry, filter: AgentNoteFilter): boolean {
  const status = filter.status ?? 'all';

  return (
    (status === 'all' || entry.state.status === status) &&
    (filter.targetTaskId === undefined || entry.state.target.taskId === filter.targetTaskId) &&
    (filter.scope === undefined || entry.state.target.taskId === undefined)
  );
}

/**
 * A Specification's agent notes (ADR 0031, lifecycle ADR 0032), oldest first, all of them (merged
 * checkouts may hold more than an add admits), filtered by effective status and target, with the
 * counts of every note by effective status.
 */
export function listAgentNotes(
  dependencies: Pick<WorkflowDependencies, 'store' | 'serialize'>,
  specId: string,
  filter: AgentNoteFilter = {},
): Promise<AgentNoteList> {
  if (filter.targetTaskId !== undefined && filter.scope !== undefined) {
    invalidFilter();
  }

  return dependencies.serialize(async () => {
    const entries = await readAgentNoteEntries(dependencies.store, specId);
    const counts = { open: 0, done: 0, rejected: 0 };
    for (const entry of entries) {
      counts[entry.state.status] += 1;
    }

    return { notes: entries.filter((entry) => matchesAgentNoteFilter(entry, filter)), counts };
  });
}

/**
 * One agent note of a Specification with its state and history; `WORKFLOW_SUBJECT_NOT_FOUND` when it
 * has none of that id.
 */
export async function readAgentNote(
  dependencies: Pick<WorkflowDependencies, 'store' | 'serialize'>,
  specId: string,
  noteId: string,
): Promise<AgentNoteEntry> {
  const entry = (await listAgentNotes(dependencies, specId)).notes.find(
    (candidate) => candidate.note.id === noteId,
  );
  if (entry === undefined) {
    throw new WorkflowError(
      'WORKFLOW_SUBJECT_NOT_FOUND',
      `The Specification has no agent note "${noteId.slice(0, 80)}".`,
    );
  }

  return entry;
}
