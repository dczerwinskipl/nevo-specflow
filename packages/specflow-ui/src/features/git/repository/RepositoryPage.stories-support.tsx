import type { AuthSessionResponse } from '@nevo/specflow-contracts/authentication';
import type { CommitFilePatch } from '@nevo/specflow-contracts/documents';
import { QueryClientProvider } from '@tanstack/react-query';
import { createMemoryHistory, RouterProvider, type RouterHistory } from '@tanstack/react-router';
import { useState } from 'react';
import { createSpecsFixture } from '../../../../test-support/specs/overview/fixtures';
import { createSpecificationWorkspaceFixture } from '../../../../test-support/specs/workspace/fixtures';
import { createSpecFlowQueryClient } from '../../../app/queryClient';
import { createSpecFlowRouter } from '../../../app/router';
import { builtInUiModuleRegistry } from '../../../app/ui-modules/builtInUiModules';
import { UiModulesProvider } from '../../../app/ui-modules/UiModulesProvider';
import { createAuthStore } from '../../../auth/store';
import type { AppLocale } from '../../../i18n';
import { StoryLocalization } from '../../../i18n/StoryLocalization';
import { createSpecFlowAppServices } from '../../../services';
import { specificationKeys } from '../../specs/read-model';
import { fakeBranchUpdateApi } from '../branch-update/BranchUpdate.stories-support';
import { fakeChangeRequestsApi } from '../change-requests/changeRequests.stories-support';
import type { CommitChangesApi } from '../changes/api';
import {
  fakeChangedFile,
  fakeManifest,
  fakeWorktree,
  samplePatch,
} from '../changes/api.stories-support';
import { fakeBranchRemoteApi } from '../remote/remote.stories-support';
import { pageStates, type PageState, type PageStateName } from './pageStates.stories-support';
import { chain, SPEC } from './reads.stories-support';

const localSession: AuthSessionResponse = {
  authenticationRequired: false,
  authenticated: false,
  user: { id: 'anna', name: 'Anna Nowak' },
  loginMethods: { password: { enabled: false }, oidc: [] },
};

const never = () => new Promise<never>(() => undefined);

const FEW = [
  'src/app/routes.tsx',
  'src/booking/CalendarPage.tsx',
  'src/booking/SlotPicker.tsx',
  'src/booking/api.ts',
  'src/booking/slots.ts',
  'src/booking/week.ts',
];

/** Every commit and comparison answers with the state's files for its last commit, or with a few. */
function changesApi(state: PageState): CommitChangesApi {
  const filesOf = (sha: string) =>
    fakeManifest((state.changed?.[sha] ?? FEW).map((path) => fakeChangedFile(path)));
  const patches = (paths: readonly { readonly path: string }[]) =>
    paths.map(({ path }): CommitFilePatch => {
      const patch = samplePatch(fakeChangedFile(path));

      return { path, state: 'patch', patch, bytes: patch.length };
    });
  const range = (head: string) => {
    const { sha: _sha, parent: _parent, ...body } = filesOf(head);

    return body;
  };

  const isHeld = state.holds?.includes('files');
  const onDisk = (state.git?.files ?? []).map(({ path }) => path);

  return {
    manifest: (_spec, sha) => Promise.resolve({ ...filesOf(sha), sha }),
    patches: (_spec, sha, { files }) => Promise.resolve({ sha, files: patches(files) }),
    rangeManifest: (_spec, base, head) =>
      isHeld ? never() : Promise.resolve({ base, head, ...range(head) }),
    rangePatches: (_spec, base, head, { files }) =>
      Promise.resolve({ base, head, files: patches(files) }),
    worktreeManifest: () =>
      isHeld ? never() : Promise.resolve(fakeWorktree(onDisk.map((path) => ({ path })))),
    worktreePatches: (_spec, { files }) =>
      Promise.resolve({
        files: files.map(({ path }) => {
          const patch = samplePatch(fakeChangedFile(path));

          return { path, state: 'patch' as const, patch, bytes: patch.length };
        }),
      }),
    conflictPatches: (_spec, { head, tip, paths }) =>
      Promise.resolve({ head, tip, files: patches(paths.map((path) => ({ path }))) }),
  };
}

export interface RepositoryPageStoryProps {
  readonly state: PageStateName;
  /** As in the address: `show=pull&item=80`. */
  readonly search?: string;
  readonly locale?: AppLocale;
  /** In place of a new one, for a test that reads where the application went. */
  readonly history?: RouterHistory;
}

function createApplication({ state: name, search = '', history }: RepositoryPageStoryProps) {
  const state: PageState = pageStates[name]();
  const { status, remote, requests, comparison, lists, holds } = state;
  const isHeld = holds?.includes('all') === true;
  const held = <T extends object>(api: T, ...reads: readonly (keyof T)[]): T =>
    isHeld ? { ...api, ...Object.fromEntries(reads.map((read) => [read, never])) } : api;
  const queryClient = createSpecFlowQueryClient();
  queryClient.setQueryDefaults(specificationKeys.all, { staleTime: Infinity });
  // As the project Runtime answers: a checkout, and no repository projection.
  const { repoContext: _none, ...workspace } = createSpecificationWorkspaceFixture('working', SPEC);
  queryClient.setQueryData(specificationKeys.detail(SPEC), {
    ...workspace,
    key: SPEC,
    title: 'Kalendarz rezerwacji',
    checkout: { kind: 'linked' },
    hasGit: false,
    hasCheckout: true,
  });
  const branches = fakeBranchUpdateApi(status!, {
    commits: lists?.branch ?? chain(comparison?.commits.total ?? 0),
    ...(lists ? { lists } : {}),
    ...(comparison ? { comparison: () => comparison } : {}),
    ...(state.runs === 'update'
      ? { runsAt: { stage: 'merge-initiated' as const } }
      : { merges: true }),
  });
  /** Of a merge that ended in the story, nothing is left on the disk. */
  const gitState = async () => {
    const isOver = status?.kind === 'operation' && (await branches.status(SPEC)).kind === 'preview';
    const { operation: _over, ...git } = state.git!;

    return isOver ? { ...git, files: [], waits: {} } : state.git!;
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
    specsOverviewApi: { getOverview: () => Promise.resolve(createSpecsFixture()) },
    specificationApi: { getSpecificationWorkspace: never },
    workspaceApi: { list: () => Promise.resolve({ projectFolderId: 'project', workspaces: [] }) },
    commitChangesApi: changesApi(state),
    checkoutGitApi: held(
      {
        state: gitState,
        commit: () => Promise.reject(new Error('Nothing is committed in this story')),
      },
      'state',
    ),
    branchUpdateApi: {
      ...held(branches, 'status', 'comparison', 'commits'),
      ...(holds?.includes('comparison') ? { comparison: never } : {}),
    },
    branchRemoteApi: held(fakeBranchRemoteApi(remote?.remote ? remote : undefined), 'state'),
    changeRequestsApi: held(
      { ...fakeChangeRequestsApi('running'), list: () => Promise.resolve(requests!) },
      'list',
    ),
  });
  const address = `/specs/${SPEC}/repository${search ? `?${search}` : ''}`;

  return {
    queryClient,
    router: createSpecFlowRouter(
      history ?? createMemoryHistory({ initialEntries: [address] }),
      services,
    ),
  };
}

/** The application at the Repository page of a Specification, with the Runtime's answers. */
export function RepositoryPageStory(props: RepositoryPageStoryProps) {
  const [{ queryClient, router }] = useState(() => createApplication(props));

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
