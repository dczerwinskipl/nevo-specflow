import type { OwnerClearedStage } from '../../specs/documents/write/pending-task-change';
import { TaskBusyError } from '../errors';
import type { ExecutionChange, WorkflowStore } from './store';

/**
 * Whether a change of one of the Task's documents is pending (Task-scoped Documents, D03): its
 * files, and possibly its `task.yaml`, are not settled until that change is final. `true`: the Engine
 * finishes it; a stage: only the owner gets it going again.
 */
export type PendingTaskDocumentChange = (
  specId: string,
  taskId: string,
) => Promise<boolean | OwnerClearedStage>;

const OWNER_CLEARS: Record<OwnerClearedStage, string> = {
  'commit-failed':
    'could not be committed (task-document-change); retry or abandon its commit, then try again.',
  'recovery-required': 'needs recovery (task-document-change); recover it, then try again.',
};

/** The Tasks whose folder a change writes: their `task.yaml` or one of their documents. */
export function tasksWrittenBy(change: ExecutionChange): string[] {
  return [
    ...new Set([
      ...(change.manifests ?? []).map((write) => write.taskId),
      ...(change.documents ?? []).map((write) => write.taskId),
    ]),
  ].sort();
}

/**
 * The store with the Specification execution store's half of D03: a change that writes a Task's
 * folder (a Task edit, removal, status decision, a Breakdown revising a draft, a finish effect) is
 * refused with `WORKFLOW_TASK_BUSY` while that Task has a pending document change, so the document
 * commit never meets a file the store rewrote. The check runs at `apply`, which every mutation
 * calls inside `serialize` (the project control lock), right before anything is written; a change
 * that writes no Task folder is not checked.
 */
export function guardTaskDocumentChanges(
  store: WorkflowStore,
  pending: PendingTaskDocumentChange,
): WorkflowStore {
  return {
    read: (specId) => store.read(specId),
    taskFiles: (specId, taskId) => store.taskFiles(specId, taskId),
    taskFolderExists: (specId, taskId) => store.taskFolderExists(specId, taskId),
    readNotes: (specId) => store.readNotes(specId),
    readRunProfile: (specId, run, sha256) => store.readRunProfile(specId, run, sha256),
    async apply(specId, change) {
      for (const taskId of tasksWrittenBy(change)) {
        const change = await pending(specId, taskId);
        if (change !== false) {
          const what =
            change === true
              ? 'is not committed yet (task-document-change); retry once it is.'
              : OWNER_CLEARS[change];

          throw new TaskBusyError(
            `A change of a document of the Task "${taskId}" ${what}`,
            change !== true,
          );
        }
      }

      return store.apply(specId, change);
    },
  };
}
