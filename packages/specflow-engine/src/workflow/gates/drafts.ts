import { sha256Hex } from '../../hash';
import type { ExecutionTask } from '../state/model';
import { ownsDraft } from '../tasks/tasks';
import type { GateDocument } from './evaluate';
import type { GateDocuments, GateDrafts } from './read';

/** A document a change creates and has not written yet: its path in the Task folder and its text. */
export interface PlannedTaskDocument {
  readonly path: string;
  readonly text: string;
}

/**
 * The drafts a `drafts` gate of the producing step `step` judges in the state `tasks` describes:
 * every Task the step owns as a draft (`ownsDraft`: status `draft`, origin produced by the step, any
 * attempt), in id order. A draft left out of a finish is `cancelled` in that state, a Task created
 * by hand is never owned, so neither is judged.
 *
 * A Task that exists on disk is read there (its registry and files: a finish never changes the
 * documents of a draft it revises). A Task the state creates (`planned` names its first document,
 * the generated `task.md` the same change writes) has nothing on disk yet: its documents are its
 * planned registry, and its first document's content state is judged on the planned text, so a
 * generated `task.md` is `baseline`. Reads only; nothing is written.
 */
export function gateDraftsOf(input: {
  readonly documents: GateDocuments;
  readonly specId: string;
  readonly step: string;
  readonly tasks: readonly ExecutionTask[];
  readonly planned?: (taskId: string) => PlannedTaskDocument | undefined;
}): GateDrafts {
  const owned = new Map(
    input.tasks
      .filter((task) => ownsDraft({ step: input.step }, task))
      .map((task) => [task.taskId, task] as const),
  );

  return {
    tasks: [...owned.values()]
      .map((task) => ({ taskId: task.taskId, title: task.title }))
      .sort((a, b) => (a.taskId < b.taskId ? -1 : a.taskId > b.taskId ? 1 : 0)),
    documentsOfType: async (taskId, documentType) => {
      const task = owned.get(taskId);
      const planned = input.planned?.(taskId);
      if (task === undefined || planned === undefined) {
        return input.documents.documentsOfType(
          { kind: 'task', specId: input.specId, taskId },
          documentType,
        );
      }

      return task.documents
        .filter((entry) => entry.type === documentType)
        .map((entry): GateDocument =>
          entry.path === planned.path
            ? {
                id: entry.id,
                present: true,
                text: planned.text,
                ...(entry.baselineRevision === sha256Hex(planned.text)
                  ? { baseline: true as const }
                  : {}),
              }
            : { id: entry.id, present: false },
        );
    },
  };
}
