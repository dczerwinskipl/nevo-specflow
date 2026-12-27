import type { QueryClient } from '@tanstack/react-query';
import { checkoutGitKey } from '../../git/read-model';
import { invalidateSpecificationWorkspace } from '../../specs/read-model';
import { taskAuthoringKeys } from '../read-model/queries';

export { taskAuthoringKeys };

/**
 * After a Task command: a change of one Task can change what the others may do (dependencies,
 * removal) and the Specification's groups and progress, so every Task projection and detail of
 * the Specification, its workspace and its own projection are refreshed (only the active ones
 * refetch). So is its Git state, which no command waits for: an unfinished Git operation can be what
 * refused it.
 */
export async function invalidateAfterTaskChange(queryClient: QueryClient, specId: string) {
  void queryClient.invalidateQueries({ queryKey: checkoutGitKey(specId) });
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
