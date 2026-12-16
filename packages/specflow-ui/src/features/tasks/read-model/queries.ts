import { specificationActionsKey } from './specificationActions';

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
