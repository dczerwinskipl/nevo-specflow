import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { ProjectRepository } from '@nevo/specflow-contracts/specs';
import { useAppServices } from '../../../app/useAppServices';
import {
  projectRepositoryKeys,
  readProjectAfterFetch,
  readProjectAgain,
  useProjectChangeRequests,
  useRemoteFetch,
} from '../read-model';
import { specsOverviewKeys } from '../../specs/read-model';
import { integrationCi } from './model/integration';
import { pullErrorNotice, pullNotice, type RemoteNotice } from '../remote/outcomes';

/**
 * The Repository of the project, for all its screens: what Git knows here and what the host knows, each
 * read on its own, the fetch the page makes when it opens and on focus, and the user's Fetch and Pull.
 * `isAtBranch`: the page of one branch is open, which makes that fetch itself, for both.
 */
export function useProjectRepository({ isAtBranch }: { readonly isAtBranch: boolean }) {
  const { projectRepositoryApi, branchRemoteApi } = useAppServices();
  const queryClient = useQueryClient();
  const git = useQuery({
    queryKey: projectRepositoryKeys.repository,
    queryFn: ({ signal }) => projectRepositoryApi.repository(signal),
    staleTime: 0,
    refetchOnWindowFocus: true,
  });
  const shown = () => queryClient.getQueryData<ProjectRepository>(projectRepositoryKeys.repository);
  const host = useProjectChangeRequests({
    isIntegrationRunning: (answer) =>
      integrationCi(shown()?.integration, answer)?.state === 'running',
  });

  /** The integration branch may have moved here. */
  function onIntegrationMoved(): Promise<void> {
    // The Branch pages compare with the local integration branch; none of them is open.
    void queryClient.invalidateQueries({ queryKey: ['git', 'branch-update'], refetchType: 'none' });
    // With other files in the main folder other Specifications are active.
    void queryClient.invalidateQueries({ queryKey: specsOverviewKeys.all });

    return readProjectAgain(queryClient);
  }

  const canFetch = git.data?.can.fetch === true && git.data.remote !== null;
  useRemoteFetch('project', {
    enabled: canFetch && !isAtBranch,
    onAnswer: (answer) => readProjectAfterFetch(queryClient, answer),
  });
  const pull = useMutation({
    mutationFn: (branch: string) => branchRemoteApi.pullIntegration({ branch }),
    onSettled: onIntegrationMoved,
  });
  const fetch = useMutation({
    mutationFn: () => branchRemoteApi.fetch({}),
    onMutate: () => pull.reset(),
    onSuccess: (answer) => readProjectAfterFetch(queryClient, answer),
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
