import { useQueryClient, type QueryKey } from '@tanstack/react-query';
import type { RepositoryRemoteState } from '@nevo/specflow-contracts/specs';
import { useRemoteFetch } from '../../../git/read-model';

const fetchedAt = (state: RepositoryRemoteState | undefined) =>
  state?.remote ? state.fetch?.at : undefined;

/**
 * A new workspace starts from the integration branch on the remote unless the project says
 * otherwise: it is fetched in the background when the form opens, and the options are read again
 * after a fetch. The form does not wait for it, and without a connection keeps the last state.
 */
export function useFreshRemoteBase(optionsKey: QueryKey): void {
  const queryClient = useQueryClient();

  useRemoteFetch('create', {
    onAnswer: async (answer, previous) => {
      const at = fetchedAt(answer);
      if (at === undefined || at === fetchedAt(previous)) {
        return;
      }

      // A read under way may have begun before the fetch: it is replaced, not joined.
      await queryClient.cancelQueries({ queryKey: optionsKey });
      await queryClient.invalidateQueries({ queryKey: optionsKey });
    },
  });
}
