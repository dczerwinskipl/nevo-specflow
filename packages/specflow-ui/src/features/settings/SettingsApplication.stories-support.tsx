import type { AuthSessionResponse } from '@nevo/specflow-contracts/authentication';
import type { ProviderDescriptor } from '@nevo/specflow-contracts/sessions';
import { QueryClientProvider } from '@tanstack/react-query';
import { createMemoryHistory, RouterProvider } from '@tanstack/react-router';
import { useEffect, useState } from 'react';
import { createFixtureSpecsOverviewApi } from '../../../test-support/specs/overview/api';
import { createSpecificationWorkspaceFixture } from '../../../test-support/specs/workspace/fixtures';
import { ApiError, type ApiErrorKind } from '../../api';
import { openSpecificationStore } from '../../app/navigation/specification-context/openSpecificationStore';
import { createSpecFlowQueryClient } from '../../app/queryClient';
import { createSpecFlowRouter } from '../../app/router';
import { builtInUiModuleRegistry } from '../../app/ui-modules/builtInUiModules';
import { UiModulesProvider } from '../../app/ui-modules/UiModulesProvider';
import { createAuthStore } from '../../auth/store';
import type { AppLocale } from '../../i18n';
import { StoryLocalization } from '../../i18n/StoryLocalization';
import { createSpecFlowAppServices } from '../../services';
import { providerLimitsScenario } from '../sessions/limits/providerLimits.stories-support';
import {
  antigravityDescriptor,
  claudeDescriptor,
  codexNotFound,
  managedProviders,
} from '../sessions/start/catalogue/providerDescriptors.stories-support';
import { specificationKeys } from '../specs/read-model/queries';
import {
  projectFile,
  roleInstructionsOf,
  withReviewerSkill,
  type ReviewerSkill,
} from './agentInstructions.stories-support';
import { settingsKeys } from './read-model';
import { settingsSetups, type SettingsSetup } from './settings.stories-support';

const pending = <T,>() => new Promise<T>(() => undefined);

const failure = (kind: ApiErrorKind, status?: number) =>
  new ApiError({
    kind,
    operation: 'settings.read',
    outcome: 'not-applied',
    retryable: kind !== 'forbidden',
    status,
  });

const localSession: AuthSessionResponse = {
  authenticationRequired: false,
  authenticated: false,
  user: { id: 'anna', name: 'Anna Nowak' },
  loginMethods: { password: { enabled: false }, oidc: [] },
};

/** Under the title the Runtime gives it. */
const claudeCode: ProviderDescriptor = { ...claudeDescriptor, title: 'Claude Code' };

const agentCatalogues = {
  ready: managedProviders.map((provider) =>
    provider.providerId === 'claude' ? claudeCode : provider,
  ),
  /** Signed out, not found and ready. */
  unavailable: [
    {
      ...claudeCode,
      readiness: 'authenticationRequired',
      signInCommand: 'claude auth login',
    },
    codexNotFound(),
    antigravityDescriptor,
  ],
  /** Claude Code stopped by its own limit, the others ready. */
  held: managedProviders.map((provider) =>
    provider.providerId === 'claude'
      ? {
          ...claudeCode,
          startHeld: {
            cause: 'provider-limit',
            until: new Date(Date.now() + 140 * 60_000).toISOString(),
          },
        }
      : provider,
  ),
} satisfies Record<string, ProviderDescriptor[]>;

export interface SettingsApplicationProps {
  readonly path: string;
  readonly setup?: SettingsSetup;
  /** How `GET /api/settings` answers; `stale`: it did once, and not since. */
  readonly read?: 'answered' | 'loading' | 'failed' | 'stale' | 'forbidden';
  /** What the reviewer role works by, and how the read of a role's skill answers. */
  readonly skill?: ReviewerSkill;
  readonly instructions?: 'answered' | 'loading' | 'failed';
  /**
   * How the catalogue of agents and their limits answer; `used-up`: Codex has used its limit, which
   * holds no start.
   */
  readonly agents?: keyof typeof agentCatalogues | 'used-up' | 'checking' | 'failed';
  /** The Documents of a Specification were open before. */
  readonly fromSpecification?: boolean;
  readonly locale?: AppLocale;
}

function createApplication({
  path,
  setup = 'repository',
  read = 'answered',
  skill = 'current',
  instructions = 'answered',
  agents = 'ready',
}: SettingsApplicationProps) {
  const settings = withReviewerSkill(settingsSetups[setup], skill);
  const queryClient = createSpecFlowQueryClient();
  queryClient.setQueryDefaults(specificationKeys.all, { staleTime: Infinity });
  queryClient.setQueryData(
    specificationKeys.detail('admission'),
    createSpecificationWorkspaceFixture('working', 'admission'),
  );
  if (read === 'stale') {
    queryClient.setQueryData(settingsKeys.values, settings, { updatedAt: 1 });
  }

  const answer = <T,>(value: T): Promise<T> =>
    agents === 'checking'
      ? pending<T>()
      : agents === 'failed'
        ? Promise.reject(failure('unavailable', 503))
        : Promise.resolve(value);
  const defaults = createSpecFlowAppServices();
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
    settingsApi: {
      access: () => Promise.resolve({ view: read !== 'forbidden', manage: false }),
      read: () =>
        read === 'loading'
          ? pending()
          : read === 'forbidden'
            ? Promise.reject(failure('forbidden', 403))
            : read === 'answered'
              ? Promise.resolve(settings)
              : Promise.reject(failure('network')),
      roleInstructions: (roleId) =>
        instructions === 'loading'
          ? pending()
          : instructions === 'failed'
            ? Promise.reject(failure('network'))
            : Promise.resolve(roleInstructionsOf(roleId, skill)),
      file: projectFile,
    },
    managedSessionsApi: {
      ...defaults.managedSessionsApi,
      providers: () =>
        answer({
          items: agentCatalogues[agents === 'unavailable' || agents === 'held' ? agents : 'ready'],
        }),
      providerLimits: () =>
        answer(
          providerLimitsScenario(
            agents === 'held'
              ? 'claudeAtLimit'
              : agents === 'used-up'
                ? 'nearAndAtLimit'
                : 'typical',
          ),
        ),
    },
  });
  const router = createSpecFlowRouter(createMemoryHistory({ initialEntries: [path] }), services);

  return { queryClient, router };
}

/** The application at a page of Settings, with fixtures in place of the Runtime. */
export function SettingsApplication(props: SettingsApplicationProps) {
  const [{ queryClient, router }] = useState(() => createApplication(props));
  const { fromSpecification = false } = props;
  // After the application's own effects, which give the tab to the user of this story.
  useEffect(() => {
    openSpecificationStore.set(
      fromSpecification
        ? {
            specId: 'admission',
            collection: 'current',
            view: 'documents',
            address: '/specs/admission/documents?collection=current',
          }
        : undefined,
    );
  }, [fromSpecification]);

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
