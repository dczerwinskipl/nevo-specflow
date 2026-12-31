import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type {
  BranchPullRequest,
  BranchPushRequest,
  IntegrationPullRequest,
  RepositoryRemoteState,
} from '@nevo/specflow-contracts/specs';
import { useAppServices } from '../../../app/useAppServices';
import { readAfterBranchUpdate } from '../branch-update/queries';
import {
  branchUpdateKeys,
  followBranchPush,
  isNamed,
  readAfterOperation,
  readAnew,
  readCheckoutAgain,
  readProjectAfterFetch,
  refKey,
  useRemoteFetch,
  type BranchRef,
} from '../read-model';
import type { RemoteState } from './remoteView';

/** How often a visible screen follows a push another window or agent started. */
const PUSHING_REFRESH_MS = 5_000;

/** The read of the branch against the remote as of the last fetch. */
export function useRemoteRead(
  ref: BranchRef,
  { enabled = true }: { readonly enabled?: boolean } = {},
) {
  const { branchRemoteApi } = useAppServices();

  return useQuery({
    queryKey: branchUpdateKeys.remote(ref),
    queryFn: ({ signal }) => branchRemoteApi.state(ref, signal),
    enabled,
    retry: false,
    refetchOnWindowFocus: true,
    refetchInterval: ({ state }) =>
      state.data?.remote && state.data.activity === 'pushing' ? PUSHING_REFRESH_MS : false,
  });
}

/** What {@link useRemoteRead} read; `undefined` without a remote. */
export function useRemoteState(ref: BranchRef): RemoteState | undefined {
  const { data } = useRemoteRead(ref);

  return data?.remote ? data : undefined;
}

/**
 * Keeps what the screen compares with fresh: a fetch on its own when the screen opens or gets focus
 * back (`paused`: not under an open dialog), and `fetch`, the owner's. Both read the branch again.
 * `onFetched`: a fetch on its own brought something newer than the screen shows; `refreshing`: it
 * runs.
 */
export function useFetchFromRemote(
  ref: BranchRef,
  state: RemoteState | undefined,
  {
    paused,
    onFetched,
  }: { readonly paused: boolean; readonly onFetched: (succeeded: boolean) => void },
) {
  const { branchRemoteApi } = useAppServices();
  const queryClient = useQueryClient();
  const refresh = () => readCheckoutAgain(queryClient, ref);
  const allowed = state?.can.fetch === true;

  const own = useRemoteFetch(refKey(ref), {
    enabled: allowed && !paused,
    // The Runtime may answer with the fetch the screen already shows: nothing to read again.
    onAnswer: (answer: RepositoryRemoteState) => {
      if (isNamed(ref)) {
        // The Repository of the project is around this page, and leaves the fetch to it.
        void readProjectAfterFetch(queryClient, answer);
      }

      const shown = queryClient.getQueryData<RemoteState>(branchUpdateKeys.remote(ref));

      if (answer.remote) {
        if (JSON.stringify(answer.fetch) === JSON.stringify(shown?.fetch)) {
          return undefined;
        }

        onFetched(answer.fetch?.failure === undefined);
      }

      return readAnew(queryClient, refresh);
    },
  });
  const fetch = useMutation({
    mutationFn: () => branchRemoteApi.fetch({}),
    // One that failed changed nothing either.
    onSettled: () => readAfterOperation(queryClient, ref, refresh, 'fetch'),
  });

  return {
    allowed,
    fetch: () => (allowed && !fetch.isPending ? fetch.mutate() : undefined),
    fetching: fetch.isPending,
    refreshing: own.fetching,
    unanswered: fetch.isError,
  };
}

/** Sends the branch as the screen shows it; the branch is read again after the answer. */
export function useBranchPush(ref: BranchRef) {
  const { branchRemoteApi } = useAppServices();
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (input: BranchPushRequest) => branchRemoteApi.push(ref, input),
    onSuccess: () => followBranchPush(queryClient, ref),
    onSettled: (_result, error, { head }) =>
      readAfterOperation(
        queryClient,
        ref,
        () => readCheckoutAgain(queryClient, ref),
        error ? undefined : 'push',
        head,
      ),
  });
}

/** Moves the branch, or the project's local integration branch, to the commit the remote has. */
export function usePulls(ref: BranchRef) {
  const { branchRemoteApi } = useAppServices();
  const queryClient = useQueryClient();
  const readAfter =
    (operation: 'pull' | 'pull-integration') => (_result: unknown, error: unknown) =>
      readAfterBranchUpdate(queryClient, ref, error ? undefined : operation);

  return {
    branch: useMutation({
      mutationFn: (input: BranchPullRequest) => branchRemoteApi.pull(ref, input),
      onSettled: readAfter('pull'),
    }),
    integration: useMutation({
      mutationFn: (input: IntegrationPullRequest) => branchRemoteApi.pullIntegration(input),
      onSettled: readAfter('pull-integration'),
    }),
  };
}
