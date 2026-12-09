import type { AgentNote } from '@nevo/specflow-contracts/documents';

import { WorkflowError } from '../errors';
import type { WorkflowDependencies } from '../operations/loaded-execution';

/** Which notes a list returns: all, or only those about one Task. */
export interface AgentNoteFilter {
  readonly targetTaskId?: string;
}

/**
 * A Specification's agent notes (ADR 0031), oldest first, all of them (merged checkouts may hold
 * more than an add admits), only those about `targetTaskId` when it is given. Read on its own, never with the execution
 * snapshot (#333).
 */
export function listAgentNotes(
  dependencies: Pick<WorkflowDependencies, 'store' | 'serialize'>,
  specId: string,
  filter: AgentNoteFilter = {},
): Promise<readonly AgentNote[]> {
  return dependencies.serialize(async () => {
    const notes = await dependencies.store.readNotes(specId);

    return filter.targetTaskId === undefined
      ? notes
      : notes.filter((note) => note.target.taskId === filter.targetTaskId);
  });
}

/** One agent note of a Specification; `WORKFLOW_SUBJECT_NOT_FOUND` when it has none of that id. */
export async function readAgentNote(
  dependencies: Pick<WorkflowDependencies, 'store' | 'serialize'>,
  specId: string,
  noteId: string,
): Promise<AgentNote> {
  const note = (await listAgentNotes(dependencies, specId)).find((entry) => entry.id === noteId);
  if (note === undefined) {
    throw new WorkflowError(
      'WORKFLOW_SUBJECT_NOT_FOUND',
      `The Specification has no agent note "${noteId.slice(0, 80)}".`,
    );
  }

  return note;
}
