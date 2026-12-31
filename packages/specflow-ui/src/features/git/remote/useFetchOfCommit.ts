import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useAppServices } from '../../../app/useAppServices';
import { branchUpdateKeys, readAnew, readCheckoutAgain } from '../read-model';
import type { RemoteState } from './remoteView';

/** As long as the Runtime answers with the last fetch instead of a new one. */
const THROTTLE_SECONDS = 60;

/** The Runtime answered with a fetch from before the commit, of this page or of another window. */
class NotFetchedYet extends Error {}

/**
 * Fetches once for `commit`, which the host names and the last fetch did not bring, and reads the
 * branch again: somebody pushed while the page was open. A fetch that the remote refused is an answer
 * and is not repeated. An answer without the commit is asked for once more, when the Runtime fetches
 * again. What ended without the commit, or without any answer, can be asked for anew after the window
 * gets the focus back. Whether it runs.
 */
export function useFetchOfCommit(specId: string, commit: string | undefined): boolean {
  const { branchRemoteApi } = useAppServices();
  const queryClient = useQueryClient();
  const { isFetching, failureCount } = useQuery({
    queryKey: ['git', 'fetch-of-commit', specId, commit],
    queryFn: async () => {
      const answer = await branchRemoteApi.fetch({ ifOlderThanSeconds: THROTTLE_SECONDS });
      await readAnew(queryClient, () => readCheckoutAgain(queryClient, specId));
      const { branch } =
        queryClient.getQueryData<RemoteState>(branchUpdateKeys.remote(specId)) ?? {};
      const isFailed = answer.remote !== null && answer.fetch?.failure !== undefined;
      if (!isFailed && branch?.remoteHead !== commit) {
        throw new NotFetchedYet();
      }

      return answer;
    },
    enabled: commit !== undefined,
    retry: (failures, error) => error instanceof NotFetchedYet && failures === 0,
    retryDelay: THROTTLE_SECONDS * 1000,
    staleTime: Infinity,
    retryOnMount: false,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
  });

  // The page does not wait for the second answer: until then it says what it knows.
  return isFetching && failureCount === 0;
}
