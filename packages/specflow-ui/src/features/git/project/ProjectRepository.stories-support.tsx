import type { AuthSessionResponse } from '@nevo/specflow-contracts/authentication';
import type { RepositoryRemoteState } from '@nevo/specflow-contracts/specs';
import { QueryClientProvider } from '@tanstack/react-query';
import { createMemoryHistory, RouterProvider, type RouterHistory } from '@tanstack/react-router';
import { useEffect, useState } from 'react';
import { createFixtureSpecsOverviewApi } from '../../../../test-support/specs/overview/api';
import { createSpecificationWorkspaceFixture } from '../../../../test-support/specs/workspace/fixtures';
import { ApiError, type ApiErrorKind } from '../../../api';
import { openSpecificationStore } from '../../../app/navigation/specification-context/openSpecificationStore';
import { createSpecFlowQueryClient } from '../../../app/queryClient';
import { createSpecFlowRouter } from '../../../app/router';
import { builtInUiModuleRegistry } from '../../../app/ui-modules/builtInUiModules';
import { UiModulesProvider } from '../../../app/ui-modules/UiModulesProvider';
import { createAuthStore } from '../../../auth/store';
import type { AppLocale } from '../../../i18n';
import { StoryLocalization } from '../../../i18n/StoryLocalization';
import { createSpecFlowAppServices } from '../../../services';
import { specificationKeys } from '../../specs/read-model';
import { fakeBranchRemoteApi } from '../remote/remote.stories-support';
import {
  PROJECT_SPEC,
  projectState,
  type ProjectState,
  type ProjectStateName,
} from './projectReads.stories-support';

const localSession: AuthSessionResponse = {
  authenticationRequired: false,
  authenticated: false,
  user: { id: 'anna', name: 'Anna Nowak' },
  loginMethods: { password: { enabled: false }, oidc: [] },
};

const failure = (kind: ApiErrorKind, status: number) =>
  new ApiError({
    kind,
    operation: 'git.project',
    outcome: 'not-applied',
    retryable: kind !== 'forbidden',
    status,
  });

const answer = <Read extends object>(read: Read | string | undefined): Promise<Read> =>
  read === undefined
    ? new Promise<never>(() => undefined)
    : typeof read === 'string'
      ? Promise.reject(read === 'forbidden' ? failure('forbidden', 403) : failure('server', 500))
      : Promise.resolve(read);

export type ProjectRequest = 'repository' | 'change-requests' | 'fetch' | 'pull';

export interface ProjectRepositoryStoryProps {
  readonly state: ProjectStateName;
  readonly screen?: 'repository' | 'branches';
  /** The Documents of a Specification were open before. */
  readonly fromSpecification?: boolean;
  /** The user has `repository.view`. */
  readonly mayView?: boolean;
  readonly locale?: AppLocale;
  readonly history?: RouterHistory;
  /** Receives every request of the page. */
  readonly requests?: ProjectRequest[];
  /** In place of the state's answers: a test can change them between two reads. */
  readonly answers?: { current: ProjectState };
  /** How long a Fetch, a Pull and a read of Git take, in ms. */
  readonly latency?: number;
  /** What a fetch brings: the answers after it. */
  readonly onFetch?: (answers: { current: ProjectState }) => RepositoryRemoteState;
}

function createApplication({
  state: name,
  screen = 'repository',
  fromSpecification = false,
  mayView = true,
  history,
  requests = [],
  answers = { current: projectState(name) },
  latency = 0,
  onFetch,
}: ProjectRepositoryStoryProps) {
  const queryClient = createSpecFlowQueryClient();
  queryClient.setQueryDefaults(specificationKeys.all, { staleTime: Infinity });
  if (fromSpecification) {
    queryClient.setQueryData(specificationKeys.detail(PROJECT_SPEC), {
      ...createSpecificationWorkspaceFixture('working', PROJECT_SPEC),
      key: PROJECT_SPEC,
      title: 'Kalendarz rezerwacji',
    });
  }

  const wait = () =>
    latency > 0 ? new Promise((resolve) => setTimeout(resolve, latency)) : Promise.resolve();

  /** The fetch that the page shows: nothing new. */
  const lastFetch = (): RepositoryRemoteState => {
    const { repository } = answers.current;

    return typeof repository === 'object' && repository.remote
      ? {
          remote: repository.remote,
          ...(repository.fetch ? { fetch: repository.fetch } : {}),
        }
      : { remote: null };
  };

  const services = createSpecFlowAppServices({
    authStore: createAuthStore(
      {
        getSession: () => Promise.resolve(localSession),
        loginWithPassword: () => Promise.reject(new Error('No sign-in in this story')),
        startOidc: () => Promise.reject(new Error('No sign-in in this story')),
        logout: () => Promise.reject(new Error('No sign-out in this story')),
      },
      localSession,
    ),
    runtimeInfoApi: { getInfo: () => Promise.resolve({ dataMode: 'project' }) },
    specsOverviewApi: createFixtureSpecsOverviewApi(),
    projectRepositoryApi: {
      access: () => Promise.resolve({ view: mayView, 'view-worktree': mayView, fetch: mayView }),
      repository: () => {
        requests.push('repository');

        return wait().then(() => answer(answers.current.repository));
      },
      changeRequests: () => {
        requests.push('change-requests');

        return answer(answers.current.host);
      },
    },
    branchRemoteApi: {
      ...fakeBranchRemoteApi(undefined),
      fetch: async () => {
        requests.push('fetch');
        await wait();

        if (onFetch) {
          return onFetch(answers);
        }

        const answered = lastFetch();
        if (!answers.current.isUnreadAfterFetch || !answered.remote) {
          return answered;
        }

        answers.current = { ...answers.current, repository: 'failed' };

        return { ...answered, fetch: { at: new Date().toISOString() } };
      },
      pullIntegration: async ({ branch }) => {
        requests.push('pull');
        await wait();
        const { repository, pull } = answers.current;
        if (pull !== 'moves' || typeof repository !== 'object') {
          return {
            branch,
            result: { moved: false, reason: 'dirty' },
            state: lastFetch(),
          };
        }

        answers.current = {
          ...answers.current,
          repository: {
            ...repository,
            integration: {
              ...repository.integration!,
              comparison: { behind: 0, ahead: 0, commits: [] },
            },
          },
        };

        return {
          branch,
          result: { moved: true, from: 'a', to: 'b' },
          state: lastFetch(),
        };
      },
    },
  });
  const address = screen === 'branches' ? '/repository/branches' : '/repository';

  return {
    queryClient,
    router: createSpecFlowRouter(
      history ?? createMemoryHistory({ initialEntries: [address] }),
      services,
    ),
  };
}

/** The application at the Repository of the project, with the Runtime's answers. */
export function ProjectRepositoryStory(props: ProjectRepositoryStoryProps) {
  const [{ queryClient, router }] = useState(() => createApplication(props));
  const { fromSpecification = false } = props;
  // After the application's own effects, which give the tab to the user of this story.
  useEffect(() => {
    openSpecificationStore.set(
      fromSpecification
        ? {
            specId: PROJECT_SPEC,
            collection: 'current',
            view: 'overview',
            address: `/specs/${PROJECT_SPEC}?collection=current`,
          }
        : undefined,
    );
  }, [fromSpecification]);

  return (
    <QueryClientProvider client={queryClient}>
      <UiModulesProvider modules={builtInUiModuleRegistry}>
        <StoryLocalization locale={props.locale ?? 'pl'}>
          <RouterProvider router={router} />
        </StoryLocalization>
      </UiModulesProvider>
    </QueryClientProvider>
  );
}
