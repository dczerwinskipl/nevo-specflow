import type { WorkflowWriteAdmission } from '../write-admission';
import type { WorkflowStore } from './store';

/**
 * The store admitting every change against the writer claims before anything is written. Every
 * kernel writer (start, finish, return, wait re-evaluation, abandon, Task create, edit, removal and
 * status) and every roll-forward of a pending change goes through `apply`, so none of them can write
 * while another agent Turn holds the Specification's checkout; reads stay available.
 */
export function guardExecutionClaims(
  store: WorkflowStore,
  admission: WorkflowWriteAdmission,
): WorkflowStore {
  return {
    read: (specId) => store.read(specId),
    taskFiles: (specId, taskId) => store.taskFiles(specId, taskId),
    taskFolderExists: (specId, taskId) => store.taskFolderExists(specId, taskId),
    readNotes: (specId, only) => store.readNotes(specId, only),
    readRunProfile: (specId, run, sha256) => store.readRunProfile(specId, run, sha256),
    async apply(specId, change) {
      await admission.admitWrite({ specId });

      return store.apply(specId, change);
    },
  };
}
