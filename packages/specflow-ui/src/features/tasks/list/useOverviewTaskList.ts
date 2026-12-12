import { useEffect, useRef } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useAppServices } from '../../../app/useAppServices';
import { taskKeys } from '../queries';

const ALL = {} as const;

/**
 * The Specification Overview's Tasks list read (`GET /api/specs/:specId/tasks`, the Tasks page's
 * read and cache entry): NOW's Next and the Tasks section come from it, so they never disagree. It
 * is not polled: it is read on mount, on focus, and again whenever `digest` changes (the polled
 * workspace's Task groups, statuses and attention marks, and its open attempts' states), so a Task
 * that becomes startable, starts or finishes reaches Next in the same refresh.
 */
export function useOverviewTaskList(specId: string, digest: string) {
  const { taskApi } = useAppServices();
  const query = useQuery({
    queryKey: taskKeys.list(specId, ALL),
    queryFn: ({ signal }) => taskApi.getTaskList(specId, ALL, signal),
    refetchOnWindowFocus: 'always',
  });
  const { refetch } = query;
  // Synchronizes the read with the workspace it follows: only a change of the digest reads again
  // (the first value is the read on mount).
  const seen = useRef(digest);
  useEffect(() => {
    if (seen.current !== digest) {
      seen.current = digest;
      // NOW and the Tasks section follow the same digest: the second joins the first read.
      void refetch({ cancelRefetch: false });
    }
  }, [digest, refetch]);

  return query;
}
