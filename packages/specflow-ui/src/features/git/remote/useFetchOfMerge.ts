import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useAppServices } from '../../../app/useAppServices';
import { readCheckoutAndHostAgain } from '../read-model';

/**
 * Fetches once when the branch needs a merge that the last fetch does not have: a pull request can be
 * merged on the host's page. Then the answers of the Runtime are read again. Whether it runs.
 */
export function useFetchOfMerge(specId: string, needed: boolean): boolean {
  const { branchRemoteApi } = useAppServices();
  const queryClient = useQueryClient();
  const { isFetching } = useQuery({
    queryKey: ['git', 'fetch-of-merge', specId],
    queryFn: async () => {
      const answer = await branchRemoteApi.fetch({});
      await readCheckoutAndHostAgain(queryClient, specId);

      return answer;
    },
    enabled: needed,
    retry: false,
    staleTime: 60_000,
  });

  return isFetching;
}
