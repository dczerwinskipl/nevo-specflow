import { useLayoutEffect, useRef } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import type { RepositoryRemoteState } from '@nevo/specflow-contracts/specs';
import { useAppServices } from '../../../app/useAppServices';

/** The Runtime answers with the last fetch when it is newer than this, whoever asked for it. */
const THROTTLE_SECONDS = 60;

/**
 * Fetches from the remote when the screen (`scope`) opens and when its window gets focus back, at
 * most once a minute; never on an interval. `onAnswer` gets the answer and the one before it, to
 * read again what a fetch changes. A request that fails is silent: the screen keeps what it shows,
 * and a fetch that Git refused is an answer with `fetch.failure`. `fetching`: until `onAnswer` is
 * done.
 */
export function useRemoteFetch(
  scope: string,
  {
    enabled = true,
    onAnswer,
  }: {
    readonly enabled?: boolean;
    readonly onAnswer: (
      answer: RepositoryRemoteState,
      previous: RepositoryRemoteState | undefined,
    ) => Promise<unknown> | void;
  },
): { readonly fetching: boolean } {
  const { branchRemoteApi } = useAppServices();
  const queryClient = useQueryClient();
  const queryKey = ['git', 'remote-fetch', scope];
  // A fetch may take long: its answer goes to the screen as it is then, not as it was at the start.
  const latest = useRef(onAnswer);
  useLayoutEffect(() => {
    latest.current = onAnswer;
  });

  const { isFetching } = useQuery({
    queryKey,
    queryFn: async () => {
      const answer = await branchRemoteApi.fetch({ ifOlderThanSeconds: THROTTLE_SECONDS });
      await latest.current(answer, queryClient.getQueryData<RepositoryRemoteState>(queryKey));

      return answer;
    },
    enabled,
    retry: false,
    staleTime: THROTTLE_SECONDS * 1000,
    refetchOnMount: 'always',
    refetchOnWindowFocus: true,
  });

  return { fetching: isFetching };
}
