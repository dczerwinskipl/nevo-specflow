import type { AuthSessionResponse } from '@nevo/specflow-contracts/authentication';
import { QueryClientProvider } from '@tanstack/react-query';
import { createMemoryHistory, RouterProvider } from '@tanstack/react-router';
import { useState } from 'react';
import { createFixtureSpecsOverviewApi } from '../../../../test-support/specs/overview/api';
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
import { fakeBranchRemoteApi, remoteScenarios } from '../remote/remote.stories-support';
import {
  fakeChangeRequestsApi,
  type ChangeRequestScenario,
} from './changeRequests.stories-support';

const SPEC_ID = 'nevo-6';

const localSession: AuthSessionResponse = {
  authenticationRequired: false,
  authenticated: false,
  user: { id: 'anna', name: 'Anna Nowak' },
  loginMethods: { password: { enabled: false }, oidc: [] },
};

export interface CiPageProps {
  readonly scenario?: ChangeRequestScenario;
  /** Commits with code wait for a push. */
  readonly unpushed?: boolean;
  /** The pull request the address names. */
  readonly number?: number;
  readonly locale?: AppLocale;
}

function createApplication({ scenario, unpushed = false, number }: CiPageProps) {
  const queryClient = createSpecFlowQueryClient();
  queryClient.setQueryDefaults(specificationKeys.all, { staleTime: Infinity });
  queryClient.setQueryData(specificationKeys.detail(SPEC_ID), {
    ...createSpecificationWorkspaceFixture('working', SPEC_ID),
    key: SPEC_ID,
    title: 'Calendar and reservations',
    // As the project Runtime answers: a checkout, and no repository projection.
    hasGit: false,
    hasCheckout: true,
  });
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
    workspaceApi: { list: () => Promise.resolve({ projectFolderId: 'project', workspaces: [] }) },
    branchRemoteApi: fakeBranchRemoteApi(remoteScenarios[unpushed ? 'to-push' : 'in-sync']()),
    changeRequestsApi: fakeChangeRequestsApi(scenario),
  });
  const address = `/specs/${SPEC_ID}/ci${number === undefined ? '' : `?number=${number}`}`;

  return {
    queryClient,
    router: createSpecFlowRouter(createMemoryHistory({ initialEntries: [address] }), services),
  };
}

/** The application at the CI/CD page, with the host's answers in place of the Runtime's. */
export function CiPage(props: CiPageProps) {
  const [{ queryClient, router }] = useState(() => createApplication(props));

  return (
    <QueryClientProvider client={queryClient}>
      <UiModulesProvider modules={builtInUiModuleRegistry}>
        <StoryLocalization locale={props.locale ?? 'en'}>
          <RouterProvider router={router} />
        </StoryLocalization>
      </UiModulesProvider>
    </QueryClientProvider>
  );
}
