const TASK_SCOPE = '/tasks/';

/**
 * The documents scope of a Task: its documents have the Specification's routes below the Task
 * (`reference.api.specification-documents`, "Task documents"). It stands for the `specId` of the
 * document reads, saves, drafts and caches, so a Task's `task` document never shares a draft or a
 * cache entry with a Specification document of the same id. Neither id can contain a `/`.
 */
export const taskDocumentScope = (specId: string, taskId: string) =>
  `${specId}${TASK_SCOPE}${taskId}`;

/** Whether a documents scope is a Task's (`taskDocumentScope`) rather than a Specification. */
export const isTaskDocumentScope = (scope: string) => scope.includes(TASK_SCOPE);

/** Extracts `{ specId, taskId }` from a Task document scope, or `undefined` for a Specification. */
export function parseTaskDocumentScope(
  scope: string,
): { readonly specId: string; readonly taskId: string } | undefined {
  if (!scope.includes(TASK_SCOPE)) {
    return undefined;
  }

  const [specId, taskId] = scope.split(TASK_SCOPE);
  if (!specId || !taskId) {
    return undefined;
  }

  return { specId, taskId };
}
