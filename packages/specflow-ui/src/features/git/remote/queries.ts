import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type {
  BranchPullRequest,
  BranchPushRequest,
  IntegrationPullRequest,
  RepositoryRemoteState,
} from '@nevo/specflow-contracts/specs';
import { useAppServices } from '../../../app/useAppServices';
import { branchUpdateKeys, invalidateAfterBranchUpdate } from '../branch-update/queries';
import { branchPushKey, changeRequestKeys, useRemoteFetch } from '../read-model';
import type { RemoteState } from './remoteView';

/** How often a visible screen follows a push another window or agent started. */
const PUSHING_REFRESH_MS = 5_000;

/** The read of the branch against the remote as of the last fetch. */
export function useRemoteRead(specId: string) {
  const { branchRemoteApi } = useAppServices();

  return useQuery({
    queryKey: branchUpdateKeys.remote(specId),
    queryFn: ({ signal }) => branchRemoteApi.state(specId, signal),
    retry: false,
    refetchOnWindowFocus: true,
    refetchInterval: ({ state }) =>
      state.data?.remote && state.data.activity === 'pushing' ? PUSHING_REFRESH_MS : false,
  });
}

/** What {@link useRemoteRead} read; `undefined` without a remote. */
export function useRemoteState(specId: string): RemoteState | undefined {
  const { data } = useRemoteRead(specId);

  return data?.remote ? data : undefined;
}

/**
 * Keeps what the screen compares with fresh: a fetch on its own when the screen opens or gets focus
 * back (`paused`: not under an open dialog), and `fetch`, the owner's. Both read the branch again.
 * `onFetched`: a fetch on its own brought something newer than the screen shows; `refreshing`: it
 * runs.
 */
export function useFetchFromRemote(
  specId: string,
  state: RemoteState | undefined,
  {
    paused,
    onFetched,
  }: { readonly paused: boolean; readonly onFetched: (succeeded: boolean) => void },
) {
  const { branchRemoteApi } = useAppServices();
  const queryClient = useQueryClient();
  const refresh = () => queryClient.invalidateQueries({ queryKey: branchUpdateKeys.all(specId) });
  const allowed = state?.can.fetch === true;

  const own = useRemoteFetch(specId, {
    enabled: allowed && !paused,
    // The Runtime may answer with the fetch the screen already shows: nothing to read again.
    onAnswer: (answer: RepositoryRemoteState) => {
      const shown = queryClient.getQueryData<RemoteState>(branchUpdateKeys.remote(specId));

      if (answer.remote) {
        if (JSON.stringify(answer.fetch) === JSON.stringify(shown?.fetch)) {
          return undefined;
        }

        onFetched(answer.fetch?.failure === undefined);
      }

      return refresh();
    },
  });
  const fetch = useMutation({ mutationFn: () => branchRemoteApi.fetch({}), onSettled: refresh });

  return {
    allowed,
    fetch: () => (allowed && !fetch.isPending ? fetch.mutate() : undefined),
    fetching: fetch.isPending,
    refreshing: own.fetching,
    unanswered: fetch.isError,
  };
}

/** Sends the branch as the screen shows it; pending until the branch is read again. */
export function useBranchPush(specId: string) {
  const { branchRemoteApi } = useAppServices();
  const queryClient = useQueryClient();

  return useMutation({
    mutationKey: branchPushKey(specId),
    mutationFn: (input: BranchPushRequest) => branchRemoteApi.push(specId, input),
    // New commits start new checks: the screens that show them follow the push.
    onSuccess: () =>
      void queryClient.invalidateQueries({ queryKey: changeRequestKeys.all(specId) }),
    onSettled: () => queryClient.invalidateQueries({ queryKey: branchUpdateKeys.all(specId) }),
  });
}

/** Moves the branch, or the project's local integration branch, to the commit the remote has. */
export function usePulls(specId: string) {
  const { branchRemoteApi } = useAppServices();
  const queryClient = useQueryClient();
  const onSettled = () => invalidateAfterBranchUpdate(queryClient, specId);

  return {
    branch: useMutation({
      mutationFn: (input: BranchPullRequest) => branchRemoteApi.pull(specId, input),
      onSettled,
    }),
    integration: useMutation({
      mutationFn: (input: IntegrationPullRequest) => branchRemoteApi.pullIntegration(input),
      onSettled,
    }),
  };
}
