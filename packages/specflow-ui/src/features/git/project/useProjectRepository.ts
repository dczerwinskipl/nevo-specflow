import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type {
  ProjectChangeRequests,
  ProjectRepository,
  RepositoryRemoteState,
} from '@nevo/specflow-contracts/specs';
import { useAppServices } from '../../../app/useAppServices';
import {
  nextRefresh,
  OVERVIEW_FOLLOW_MS,
  projectRepositoryKeys,
  readAnew,
  useRemoteFetch,
} from '../read-model';
import { specsOverviewKeys } from '../../specs/read-model';
import { integrationCi } from './model/integration';
import { pullErrorNotice, pullNotice, type RemoteNotice } from '../remote/outcomes';

/** Everything but the fetch: when it changed, what the host was asked about is another state. */
const gitOf = ({ fetch: _fetch, ...git }: ProjectRepository) => JSON.stringify(git);

const fetchOf = ({ fetch }: Extract<RepositoryRemoteState, { fetch?: unknown }>) => ({
  ...(fetch?.at === undefined ? {} : { at: fetch.at }),
  ...(fetch?.failure ? { failure: { kind: fetch.failure.kind } } : {}),
});

const isSame = (one: unknown, other: unknown) => JSON.stringify(one) === JSON.stringify(other);

/** Read again once a minute while a check that the page shows runs, and only then. */
function followCi(
  repository: ProjectRepository | undefined,
  data: ProjectChangeRequests | undefined,
): number | false {
  if (data?.status !== 'available') {
    return false;
  }

  const isRunning =
    integrationCi(repository?.integration, data)?.state === 'running' ||
    data.changeRequests.some(({ ci }) => ci?.result === 'running');

  return nextRefresh({
    activity: isRunning ? 'running' : 'settled',
    failure: data.failure,
    waitingSince: undefined,
    now: Date.now(),
    pause: OVERVIEW_FOLLOW_MS,
  });
}

/**
 * The Repository of the project, for all its screens: what Git knows here and what the host knows, each
 * read on its own, the fetch the page makes when it opens and on focus, and the user's Fetch and Pull.
 */
export function useProjectRepository() {
  const { projectRepositoryApi, branchRemoteApi } = useAppServices();
  const queryClient = useQueryClient();
  const whenShown = { staleTime: 0, refetchOnWindowFocus: true } as const;
  const git = useQuery({
    queryKey: projectRepositoryKeys.repository,
    queryFn: ({ signal }) => projectRepositoryApi.repository(signal),
    ...whenShown,
  });
  const shown = () => queryClient.getQueryData<ProjectRepository>(projectRepositoryKeys.repository);
  const host = useQuery<ProjectChangeRequests>({
    queryKey: projectRepositoryKeys.changeRequests,
    queryFn: ({ signal }) => projectRepositoryApi.changeRequests(signal),
    ...whenShown,
    refetchInterval: ({ state }) => followCi(shown(), state.data),
  });

  /** The host is asked again only when Git has something else than it was asked about. */
  async function readAgain(): Promise<void> {
    const before = shown();
    await readAnew(queryClient, () =>
      queryClient.invalidateQueries({ queryKey: projectRepositoryKeys.repository }),
    );
    const after = shown();
    if (!before || !after || gitOf(before) !== gitOf(after)) {
      await readAnew(queryClient, () =>
        queryClient.invalidateQueries({ queryKey: projectRepositoryKeys.changeRequests }),
      );
    }
  }

  async function onFetched(answer: RepositoryRemoteState): Promise<void> {
    const before = shown();
    if (answer.remote && before) {
      const fetch = fetchOf(answer);
      // The Runtime may answer with the fetch the page already shows.
      if (isSame(fetch, before.fetch ?? {})) {
        return;
      }

      if (fetch.failure) {
        // It moved nothing.
        queryClient.setQueryData<ProjectRepository>(projectRepositoryKeys.repository, {
          ...before,
          fetch,
        });

        return;
      }
    }

    await readAgain();
  }

  /** The integration branch may have moved here. */
  function onIntegrationMoved(): Promise<void> {
    // The Branch pages compare with the local integration branch; none of them is open.
    void queryClient.invalidateQueries({ queryKey: ['git', 'branch-update'], refetchType: 'none' });
    // With other files in the main folder other Specifications are active.
    void queryClient.invalidateQueries({ queryKey: specsOverviewKeys.all });

    return readAgain();
  }

  const canFetch = git.data?.can.fetch === true && git.data.remote !== null;
  useRemoteFetch('project', { enabled: canFetch, onAnswer: onFetched });
  const pull = useMutation({
    mutationFn: (branch: string) => branchRemoteApi.pullIntegration({ branch }),
    onSettled: onIntegrationMoved,
  });
  const fetch = useMutation({
    mutationFn: () => branchRemoteApi.fetch({}),
    onMutate: () => pull.reset(),
    onSuccess: onFetched,
  });
  const fetchedAt = git.data?.fetch?.at;
  const pulled: RemoteNotice | undefined = pull.error
    ? pullErrorNotice(pull.error)
    : pull.data
      ? pullNotice(pull.data.result, pull.data.branch)
      : undefined;

  return {
    git,
    host,
    fetch: {
      /** Absent without the right to fetch, or a remote. */
      run: canFetch ? () => fetch.mutate() : undefined,
      isRunning: fetch.isPending,
      /** The Runtime did not answer, and no fetch has succeeded since. */
      isUnanswered:
        fetch.isError && (fetchedAt === undefined || Date.parse(fetchedAt) < fetch.submittedAt),
    },
    pull: {
      run: (branch: string) => pull.mutate(branch),
      isRunning: pull.isPending,
      notice: pulled,
    },
    onIntegrationMoved,
  };
}

export type ProjectRepositoryState = ReturnType<typeof useProjectRepository>;
/** What a screen shows once Git answered. */
export type ShownRepository = ProjectRepositoryState & { readonly repository: ProjectRepository };
