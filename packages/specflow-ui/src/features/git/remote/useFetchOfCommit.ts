import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useAppServices } from '../../../app/useAppServices';
import { branchUpdateKeys, readAnew, readCheckoutAgain } from '../read-model';
import type { RemoteState } from './remoteView';

/** As long as the Runtime answers with the last fetch instead of a new one. */
const THROTTLE_SECONDS = 60;

/** The Runtime answered with the fetch that the page shows already: it did not look for the commit. */
class NotFetchedYet extends Error {}

/**
 * Fetches once for `commit`, which the host names and the last fetch did not bring, and reads the
 * branch again: somebody pushed while the page was open. Once per commit, also when it fails. Only an
 * answer from before is asked for once more, when the Runtime fetches again. Whether it runs.
 */
export function useFetchOfCommit(specId: string, commit: string | undefined): boolean {
  const { branchRemoteApi } = useAppServices();
  const queryClient = useQueryClient();
  const { isFetching, failureCount } = useQuery({
    queryKey: ['git', 'fetch-of-commit', specId, commit],
    queryFn: async () => {
      const shown = queryClient.getQueryData<RemoteState>(branchUpdateKeys.remote(specId))?.fetch;
      const answer = await branchRemoteApi.fetch({ ifOlderThanSeconds: THROTTLE_SECONDS });
      const found = answer.remote ? answer.fetch : undefined;
      if (shown && !found?.failure && JSON.stringify(found) === JSON.stringify(shown)) {
        throw new NotFetchedYet();
      }

      await readAnew(queryClient, () => readCheckoutAgain(queryClient, specId));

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
