import type { AuthSessionResponse } from '@nevo/specflow-contracts/authentication';
import type { CommitsMoveRequest, RepositoryRemoteState } from '@nevo/specflow-contracts/specs';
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
import { fakeMove, type MoveStateName } from './move/moves.stories-support';
import {
  namedBranchApis,
  namedBranchState,
  projectOf,
  type FolderNow,
  type NamedBranchStateName,
} from './namedBranch.stories-support';
import type { Refusals } from './movingBranch.stories-support';
import {
  PROJECT_SPEC,
  hostOf,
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

export interface ProjectRepositoryStoryProps {
  readonly state: ProjectStateName;
  /** At the page of a branch by its name, in this state of it, in a project that has only that one. */
  readonly branch?: NamedBranchStateName | undefined;
  /** As in the address of that page: `show=pull&item=80`. */
  readonly search?: string;
  readonly screen?: 'repository' | 'branches';
  /** The Documents of a Specification were open before. */
  readonly fromSpecification?: boolean;
  /** The user has `repository.view`. */
  readonly mayView?: boolean;
  readonly locale?: AppLocale;
  readonly history?: RouterHistory;
  /** Receives every request of the page. */
  readonly requests?: string[];
  /** In place of the state's answers: a test can change them between two reads. */
  readonly answers?: { current: ProjectState };
  /** What the folder of the branch answers now. */
  readonly folder?: FolderNow;
  /** What the next command on the branch fails with. */
  readonly refusals?: Refusals;
  /** What a move of the unpushed commits of `main` answers; a test can change it. */
  readonly move?: MoveStateName | { name: MoveStateName };
  /** Receives every request to move them. */
  readonly moved?: CommitsMoveRequest[];
  /** How long a Fetch, a Pull, a move and a read of Git take: in ms, or until a test lets them answer. */
  readonly latency?: number | (() => Promise<void>);
  /** What a fetch brings: the answers after it. */
  readonly onFetch?: (answers: { current: ProjectState }) => RepositoryRemoteState;
}

function stateOf(name: ProjectStateName, branch: NamedBranchStateName | undefined): ProjectState {
  if (branch === undefined) {
    return projectState(name);
  }

  const { reads } = namedBranchState(branch);
  const repository = projectOf(namedBranchState(branch));
  const { requests, comparison } = reads;
  const pull = requests?.status === 'available' ? requests.changeRequests[0] : undefined;
  const isMerged = pull?.state === 'merged' && comparison?.commits.rest === 0;
  const merges = repository.branches.entries
    .filter(({ name: one }) => one !== 'main')
    .map(({ name: one, head }) => ({
      name: one,
      head,
      ...(isMerged
        ? { state: 'merged' as const, changeRequest: pull }
        : { state: 'not-merged' as const }),
    }));

  return {
    repository,
    pull: 'moves',
    host: hostOf(repository, { changeRequests: [], merges: { branches: merges } }),
  };
}

function createApplication({
  state: name,
  branch,
  search,
  screen = 'repository',
  fromSpecification = false,
  mayView = true,
  history,
  requests = [],
  answers = { current: stateOf(name, branch) },
  latency = 0,
  folder,
  refusals,
  move = 'usual',
  moved = [],
  onFetch,
}: ProjectRepositoryStoryProps) {
  const named = namedBranchState(branch ?? 'not-checked-out');
  const byName = namedBranchApis(
    named,
    branch ? requests : [],
    branch === undefined,
    folder,
    refusals,
  );
  const queryClient = createSpecFlowQueryClient();
  queryClient.setQueryDefaults(specificationKeys.all, { staleTime: Infinity });
  if (fromSpecification) {
    queryClient.setQueryData(specificationKeys.detail(PROJECT_SPEC), {
      ...createSpecificationWorkspaceFixture('working', PROJECT_SPEC),
      key: PROJECT_SPEC,
      title: 'Kalendarz rezerwacji',
    });
  }

  const wait = (): Promise<void> => {
    if (typeof latency === 'function') {
      return latency();
    }

    return latency > 0 ? new Promise((resolve) => setTimeout(resolve, latency)) : Promise.resolve();
  };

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

  /** The integration branch is at the commit of the remote's. */
  const levelMain = () => {
    const { repository } = answers.current;
    if (typeof repository === 'object') {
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
    }
  };

  const services = createSpecFlowAppServices({
    ...byName.services,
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
      checkout: byName.checkout,
      ...fakeMove(typeof move === 'string' ? { name: move } : move, {
        wait,
        onRead: () => requests.push('commits-move'),
        onRequest: (request) => moved.push(request),
        onMoved: levelMain,
      }),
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
      ...byName.services.branchRemoteApi,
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
        requests.push('pull-integration');
        await wait();
        const { repository, pull } = answers.current;
        if (pull !== 'moves' || typeof repository !== 'object') {
          return {
            branch,
            result: { moved: false, reason: 'dirty' },
            state: lastFetch(),
          };
        }

        levelMain();
        if (named.name === branch) {
          byName.pullMain();
        }

        return {
          branch,
          result: { moved: true, from: 'a', to: 'b' },
          state: lastFetch(),
        };
      },
    },
  });
  const address = branch
    ? `/repository/branches/${named.name}${search ? `?${search}` : ''}`
    : screen === 'branches'
      ? '/repository/branches'
      : '/repository';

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
