import type { QueryClient } from '@tanstack/react-query';
import { invalidateSpecificationWorkspace } from '../../specs/read-model';
import { specificationActionsKey } from '../read-model/specificationActions';

/**
 * Task authoring caches, under the Specification scope like the Task detail
 * (`['specifications', specId, 'task', taskId]`).
 */
export const taskAuthoringKeys = {
  specificationActions: specificationActionsKey,
  all: (specId: string) => ['specifications', specId, 'task-authoring'] as const,
  taskActions: (specId: string, taskId: string) =>
    [...taskAuthoringKeys.all(specId), taskId, 'actions'] as const,
  documents: (specId: string, taskId: string) =>
    [...taskAuthoringKeys.all(specId), taskId, 'documents'] as const,
  projectDocuments: (query: string) => ['docs', 'search', query] as const,
  catalogue: ['task-authoring', 'catalogue'] as const,
};

/**
 * After a Task command: a change of one Task can change what the others may do (dependencies,
 * removal) and the Specification's groups and progress, so every Task projection and detail of
 * the Specification, its workspace and its own projection are refreshed (only the active ones
 * refetch).
 */
export async function invalidateAfterTaskChange(queryClient: QueryClient, specId: string) {
  await Promise.all([
    queryClient.invalidateQueries({ queryKey: taskAuthoringKeys.all(specId) }),
    queryClient.invalidateQueries({ queryKey: ['specifications', specId, 'task'] }),
    queryClient.invalidateQueries({ queryKey: ['specifications', specId, 'task-list'] }),
    queryClient.invalidateQueries({
      queryKey: taskAuthoringKeys.specificationActions(specId),
      exact: true,
    }),
    invalidateSpecificationWorkspace(queryClient, specId),
  ]);
}

/**
 * After a Task document is saved: exit gates and process artifacts read the Task's documents, so
 * its projection and document tree are refreshed. So is the Specification's projection: its
 * breakdown's drafts gate reads each draft's task.md (the Overview's "Done when").
 */
export async function invalidateAfterTaskDocumentSave(queryClient: QueryClient, specId: string) {
  await Promise.all([
    queryClient.invalidateQueries({ queryKey: taskAuthoringKeys.all(specId) }),
    queryClient.invalidateQueries({
      queryKey: taskAuthoringKeys.specificationActions(specId),
      exact: true,
    }),
  ]);
}
