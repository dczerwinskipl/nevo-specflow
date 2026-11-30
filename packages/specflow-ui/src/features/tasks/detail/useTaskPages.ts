import { isHttpClientError } from '@nevo/http-client';
import { useInfiniteQuery, useQueryClient, type InfiniteData } from '@tanstack/react-query';
import type { TaskHistoryPage, TaskSnapshot } from '@nevo/specflow-contracts/specs/workspace';
import { useAppServices } from '../../../app/useAppServices';
import { taskKeys } from '../queries';

export function useTaskHistory(specId: string, taskId: string, snapshot?: TaskSnapshot) {
  const { taskApi } = useAppServices();
  const client = useQueryClient();
  const section = snapshot?.sections.history;
  const token = section?.state === 'available' ? section.data.token : undefined;
  const detailKey = taskKeys.detail(specId, taskId);
  const query = useInfiniteQuery({
    queryKey: [...detailKey, 'history', snapshot?.revision, token],
    // A new Task revision (an agent's attempt moves it on every refresh) is a new key: keep the
    // pages read so far until the new read lands, so the history updates in place instead of
    // blanking to its loading state. Only the same Task's pages: another Task starts empty.
    placeholderData: (
      previous: InfiniteData<TaskHistoryPage, string | undefined> | undefined,
      previousQuery: { readonly queryKey: readonly unknown[] } | undefined,
    ) =>
      previousQuery && detailKey.every((part, index) => previousQuery.queryKey[index] === part)
        ? previous
        : undefined,
    initialPageParam: undefined as string | undefined,
    enabled: Boolean(token && typeof taskApi.getHistory === 'function'),
    queryFn: ({ pageParam, signal }) => {
      if (!taskApi.getHistory || !token) {
        throw new Error('Task history reader unavailable');
      }

      return taskApi.getHistory(specId, taskId, token, pageParam, signal);
    },
    getNextPageParam: (page) => page.nextCursor ?? undefined,
    retry: false,
  });
  const retryPage = async () => {
    if (isHttpClientError(query.error) && query.error.status === 409) {
      await client.invalidateQueries({ queryKey: taskKeys.detail(specId, taskId), exact: true });
    } else {
      await query.fetchNextPage();
    }
  };

  return {
    ...query,
    retryPage,
    accessDenied: isHttpClientError(query.error) && query.error.status === 403,
    readerAvailable: typeof taskApi.getHistory === 'function',
  };
}
