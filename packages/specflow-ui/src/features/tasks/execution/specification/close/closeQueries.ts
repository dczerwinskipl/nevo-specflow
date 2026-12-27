import type { QueryClient } from '@tanstack/react-query';
import { specsOverviewKeys } from '../../../../specs/read-model';
import { workspaceKeys } from '../../../../workspaces/read-model';
import { invalidateAfterTaskChange } from '../../../authoring/queries';

export const closeKeys = {
  /** `GET .../close/pending`: the Close of the Specification that is to be finished. */
  pending: (specId: string) => ['close-pending', specId] as const,
  /** What became of a Close whose answer was lost, or that another one waits for. */
  recorded: (specId: string, operationId: string | undefined) =>
    ['close-recorded', specId, operationId] as const,
  /** Whether the Specification is in the archive. */
  archived: (specId: string) => ['close-archived', specId] as const,
};

/**
 * After a Close, or a part of it: the Specification may be archived and its worktree gone, so its
 * own reads, the list of Specifications and the list of worktrees are read again.
 */
export async function invalidateAfterClose(queryClient: QueryClient, specId: string) {
  await Promise.all([
    invalidateAfterTaskChange(queryClient, specId),
    queryClient.invalidateQueries({ queryKey: specsOverviewKeys.all }),
    queryClient.invalidateQueries({ queryKey: workspaceKeys.list }),
  ]);
}
