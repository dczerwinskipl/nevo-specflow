import type { AuthSessionResponse } from '@nevo/specflow-contracts/authentication';
import type { SpecificationTaskResponse } from '@nevo/specflow-contracts/specs/workspace';
import { DesignCaptureProvider } from '@nevo/figma-capture/metadata';
import { RouterProvider, createMemoryHistory } from '@tanstack/react-router';
import type { Meta, StoryObj } from '@storybook/react-vite';
import { useMemo, useRef } from 'react';
import { useCachedQueryState } from './useCachedQueryState';
import type { SpecsOverview as Catalogue } from '../features/specs/overview/model';
import { HttpClientError, createHttpClient } from '@nevo/http-client';

import type { AppLocale } from '../i18n';
import { StoryLocalization } from '../i18n/StoryLocalization';

import type { AuthApi } from '../auth/api';
import { createAuthStore } from '../auth/store';
import { createSpecFlowRouter } from './router';

type AuthMode =
  'local' | 'required' | 'authenticated' | 'authenticated-refresh-failure' | 'unavailable';

import { QueryClientProvider } from '@tanstack/react-query';
import { createSpecFlowQueryClient } from './queryClient';
import { builtInUiModuleRegistry } from './ui-modules/builtInUiModules';
import { UiModulesProvider } from './ui-modules/UiModulesProvider';
import { createSpecFlowAppServices } from '../services';
import { specificationKeys } from '../features/specs/read-model/queries';
import { taskKeys } from '../features/tasks/queries';
import { documentKeys } from '../features/documents/read-model/queries';
import type { DocumentsApi } from '../features/documents/api';
import type { SpecificationWorkspaceData } from '../features/specs/read-model/model';
import { documentContentFixture, documentTreeFixture } from '../../test-support/documents/fixtures';
import {
  createSpecificationWorkspaceFixture,
  type SpecificationScenario,
} from '../../test-support/specs/workspace/fixtures';
import { createSpecsFixture } from '../../test-support/specs/overview/fixtures';
import { specsOverviewKeys } from '../features/specs/overview/data/queries';
import type { SpecsOverviewApi } from '../features/specs/overview/data/api';
import { createFixtureSpecsOverviewApi } from '../../test-support/specs/overview/api';
import {
  createWorkspaceIntegrationApi,
  createTaskIntegrationApi,
  createDocumentIntegrationApi,
} from '../../test-support/specs/workspace/api';
import { taskResourceFixture } from '../../test-support/tasks/resource';
import { settleViewport } from '../test-support/viewportSettle.stories-support';

const longTaskTitle =
  'Verify workflow routing between Specifications, including application navigation and project evidence before readiness confirmation';

export function RoutedApplication({
  authMode = 'local',
  locale = 'en',
  path = '/',
  specsStatus,
  integrationDto = false,
  navigationScenario,
  cancelNavigation = false,
  catalogueFailure,
  navigationFailure = false,
  loadingDelayMs = 0,
  dataMode = 'demo',
}: {
  authMode?: AuthMode;
  locale?: AppLocale;
  path?: string;
  specsStatus?: 401 | 403;
  integrationDto?: boolean;
  navigationScenario?:
    | 'attention'
    | 'partial'
    | 'stale'
    | 'stale-keyed'
    | 'context-failed'
    | 'unavailable'
    | 'long'
    | 'identity'
    | 'revoked';
  cancelNavigation?: boolean;
  catalogueFailure?: 'wrong-collection' | 'invalid-progress';
  navigationFailure?: boolean;
  loadingDelayMs?: number;
  /** `demo` renders the demo Documents workspace; `project` renders the aggregate Documents view. */
  dataMode?: 'project' | 'demo';
}) {
  const catalogueRequests = useRef(0);
  const queryClient = useMemo(() => {
    const query = createSpecFlowQueryClient();
    query.setQueryDefaults(specificationKeys.all, { staleTime: Infinity });
    if (navigationScenario === 'identity' || navigationScenario === 'long') {
      query.setQueryData(specsOverviewKeys.collection('current'), createSpecsFixture());
      query.setQueryDefaults(specsOverviewKeys.all, { staleTime: Infinity });
    }

    const listedSpecifications = [
      ...createSpecsFixture().items,
      ...createSpecsFixture('archive').items,
    ];
    const knownIds = [
      ...listedSpecifications.map((item) => item.id),
      'archive-0',
      'admission',
      'empty-scaffold',
      'preparing-spec',
      'conflict-spec',
      'no-git-spec',
      'docs-spec',
    ];
    for (const id of integrationDto ? [] : new Set(knownIds)) {
      const scenario: SpecificationScenario = id.includes('empty')
        ? 'empty'
        : id.includes('preparing')
          ? 'preparing'
          : id.includes('conflict')
            ? 'git-conflict'
            : id.includes('no-git')
              ? 'no-git'
              : 'working';
      const source = listedSpecifications.find((item) => item.id === id);
      const prepared = createSpecificationWorkspaceFixture(scenario, id);
      // Routed Storybook navigation must preserve the identity opened from Overview.
      // Pure component scenarios still exercise their independent rich fixtures.
      let fixture = source
        ? {
            ...prepared,
            title: source.title,
            intro: source.title,
          }
        : prepared;
      if (navigationScenario) {
        fixture = {
          ...fixture,
          ...(navigationScenario === 'stale-keyed' ? { key: 'ADM-7' } : {}),
          ...(navigationScenario === 'long'
            ? {
                title:
                  'Very long specification identity describing orchestration across independently continuing agent sessions, document updates, review handovers, workspace transitions and repository boundaries',
                intro: undefined,
              }
            : {}),
          sessions: Array.from({ length: 4 }, (_, index) => ({
            id: `navigation-${index}`,
            title:
              navigationScenario === 'long'
                ? `Review of orchestration boundaries: a long readable title describing the current investigation and subsequent implementation work (${index + 1})`
                : [
                    'Review · TASK-03',
                    'Implement · TASK-04',
                    'Spec review · TASK-05',
                    'Verify · TASK-06',
                  ][index]!,
            activityCode: index === 0 ? ('attention' as const) : ('active' as const),
          })),
          ...(navigationScenario === 'unavailable'
            ? {
                sectionAvailability: {
                  ...fixture.sectionAvailability,
                  sessions: 'unavailable' as const,
                },
              }
            : {}),
        };
        if (navigationScenario === 'partial') {
          fixture = {
            ...fixture,
            sessions: [...fixture.sessions, { id: 'unknown', title: 'Unknown activity' }],
          };
        }
      }

      query.setQueryData(specificationKeys.detail(id), fixture);
      if (navigationScenario === 'stale' || navigationScenario === 'stale-keyed') {
        query
          .getQueryCache()
          .find({ queryKey: specificationKeys.detail(id), exact: true })
          ?.setState({ status: 'error', error: new Error('Refresh unavailable') });
      }

      // The Specification's information could not be read at all (no snapshot to keep).
      if (navigationScenario === 'context-failed') {
        query
          .getQueryCache()
          .find({ queryKey: specificationKeys.detail(id), exact: true })
          ?.setState({ status: 'error', data: undefined, error: new Error('Unavailable') });
      }

      if (navigationScenario === 'revoked') {
        query
          .getQueryCache()
          .find({ queryKey: specificationKeys.detail(id), exact: true })
          ?.setState({
            status: 'error',
            error: new HttpClientError('Access revoked', { kind: 'http', status: 403 }),
          });
      }

      for (const group of fixture.taskGroups) {
        for (const task of group.tasks) {
          query.setQueryData(taskKeys.detail(id, task.id), {
            task: {
              id: task.id,
              title: navigationScenario === 'long' ? longTaskTitle : task.title,
              status: {
                id: task.lifecycle ?? 'pending',
                label: task.status,
                lifecycle: task.lifecycle ?? 'pending',
              },
            },
            purpose: task.purpose,
            acceptanceCriteria: [...(task.acceptanceCriteria ?? [])],
            workflow: task.workflow,
            resource: taskResourceFixture(),
          } satisfies SpecificationTaskResponse);
        }
      }

      for (const doc of fixture.documents) {
        query.setQueryData(
          documentKeys.detail(id, doc.id),
          documentContentFixture({
            id: doc.id,
            path: `${doc.id}.md`,
            title: doc.title,
            content:
              doc.content ??
              (doc.sections ?? [])
                .map((section) =>
                  [
                    '# ' + section.heading,
                    section.content ?? '',
                    ...(section.items ?? []).map((item) => '- ' + item),
                  ].join('\n\n'),
                )
                .join('\n\n'),
            revision: 'story-fixture',
          }),
        );
      }
    }

    return query;
  }, [integrationDto, navigationScenario]);
  const auth = useMemo(() => storyAuthStore(authMode), [authMode]);

  const services = useMemo(() => {
    const specsOverviewApi: SpecsOverviewApi = specsStatus
      ? {
          getOverview: () =>
            Promise.reject(
              new HttpClientError('Status fixture', { kind: 'http', status: specsStatus }),
            ),
        }
      : catalogueFailure
        ? {
            getOverview: () => {
              catalogueRequests.current++;
              const data = createSpecsFixture();

              return Promise.resolve(
                catalogueFailure === 'wrong-collection'
                  ? { ...data, collection: 'archive' as const }
                  : {
                      ...data,
                      items: data.items.map((item) => ({
                        ...item,
                        progress: { completed: 1, total: 0 },
                      })),
                    },
              );
            },
          }
        : createFixtureSpecsOverviewApi();

    const http = createHttpClient();
    if (specsStatus === 401) {
      // Exercise real application composition: typed API -> protected transport
      // -> AuthRecoveryCoordinator -> session -> Login. A fake feature API
      // would bypass the global mechanism and falsely test route-local recovery.
      http.get = (url: string) => {
        if (url === '/api/specs/overview') {
          return Promise.reject(new HttpClientError('Unauthorized', { kind: 'http', status: 401 }));
        }

        return Promise.reject(new Error(`Unconfigured Storybook HTTP GET: ${url}`));
      };
    }

    const wait = () => new Promise<void>((resolve) => setTimeout(resolve, loadingDelayMs));
    const workspaceSource = createWorkspaceIntegrationApi();
    const taskSource = createTaskIntegrationApi();
    const documentSource = createDocumentIntegrationApi();
    // The Documents workspace reads the tree through the documents port of the Runtime mode: the
    // tree lists the documents of the Specification fixture (the integration DTO has one).
    const documentsApi: DocumentsApi = {
      emulated: dataMode === 'demo',
      documentTree: async (specId) => {
        await wait();
        const fixture = queryClient.getQueryData<SpecificationWorkspaceData>(
          specificationKeys.detail(specId),
        );

        return documentTreeFixture({
          documents: integrationDto
            ? [{ id: 'spec', path: 'specification.md', type: 'overview', protected: true }]
            : (fixture?.documents ?? []).map((doc) => ({ id: doc.id, path: `${doc.id}.md` })),
        });
      },
      catalogue: () => Promise.reject(new Error('No catalogue in this story')),
      operateDocument: () => Promise.reject(new Error('No writes in this story')),
      addDocuments: () => Promise.reject(new Error('No writes in this story')),
      addFolder: () => Promise.reject(new Error('No writes in this story')),
      save: () => Promise.reject(new Error('No writes in this story')),
    };

    return createSpecFlowAppServices({
      demoDocumentsApi: documentsApi,
      projectDocumentsApi: documentsApi,
      http,
      authStore: auth,
      runtimeInfoApi: { getInfo: () => Promise.resolve({ dataMode }) },
      ...(specsStatus === 401 ? {} : { specsOverviewApi }),
      ...(integrationDto
        ? {
            specificationApi: {
              getSpecificationWorkspace: async (...args) => {
                await wait();

                return workspaceSource.getSpecificationWorkspace(...args);
              },
            },
            taskApi: {
              getTask: async (...args) => {
                await wait();

                return taskSource.getTask(...args);
              },
              getTaskList: async (...args) => {
                await wait();

                return taskSource.getTaskList(...args);
              },
            },
            documentApi: {
              getDocument: async (...args) => {
                await wait();

                return documentSource.getDocument(...args);
              },
            },
          }
        : {}),
    });
  }, [auth, specsStatus, integrationDto, catalogueFailure, loadingDelayMs, dataMode, queryClient]);

  const router = useMemo(() => {
    const history = createMemoryHistory({ initialEntries: [path] });
    if (cancelNavigation) {
      history.block({ blockerFn: () => true, enableBeforeUnload: false });
    }

    const result = createSpecFlowRouter(history, services);
    if (navigationFailure) {
      result.navigate = () => Promise.reject(new Error('Navigation failed'));
    }

    return result;
  }, [path, services, cancelNavigation, navigationFailure]);

  return (
    <QueryClientProvider client={queryClient}>
      <UiModulesProvider modules={builtInUiModuleRegistry}>
        <StoryLocalization locale={locale}>
          <RouterProvider router={router} />
          {catalogueFailure ? (
            <CatalogueCacheProbe requestCount={() => catalogueRequests.current} />
          ) : null}
        </StoryLocalization>
      </UiModulesProvider>
    </QueryClientProvider>
  );
}

function CatalogueCacheProbe({ requestCount }: { requestCount: () => number }) {
  const state = useCachedQueryState<Catalogue>(specsOverviewKeys.collection('current'));

  return (
    <output
      className="sr-only"
      aria-label="Catalogue fetch attempts"
      data-catalogue-status={state?.status}
      data-catalogue-present={Boolean(state?.data)}
    >
      {requestCount()}
    </output>
  );
}

const meta = {
  title: 'SpecFlow/Screens/Application Shell',
  component: RoutedApplication,
  excludeStories: ['RoutedApplication'],
  parameters: { layout: 'fullscreen' },
} satisfies Meta<typeof RoutedApplication>;

export default meta;
type Story = StoryObj<typeof meta>;
const pickerFirstFailurePlay: NonNullable<Story['play']> = async ({
  canvas,
  canvasElement,
  userEvent,
}) => {
  await userEvent.click(await canvas.findByRole('button', { name: /Current specification/ }));
  const doc = canvasElement.ownerDocument;
  await waitFor(
    () =>
      doc
        .querySelector('.popover-content[data-state="open"]')
        ?.textContent?.includes('Specification catalogue unavailable') ?? false,
    'Picker must reject malformed catalogue',
  );
  if (doc.querySelectorAll('[role="option"]').length !== 1) {
    throw new Error('Only independently permitted current identity may remain in failed picker');
  }

  const probe = canvas.getByLabelText('Catalogue fetch attempts');
  if (
    probe.getAttribute('data-catalogue-present') !== 'false' ||
    probe.getAttribute('data-catalogue-status') !== 'error'
  ) {
    throw new Error('Malformed response must never be successful cache data');
  }

  const browse = doc.querySelector<HTMLAnchorElement>(
    '.popover-content[data-state="open"] a[href="/?collection=current"]',
  );
  if (!browse) {
    throw new Error('Browse all destination missing');
  }

  await userEvent.click(browse);
  await canvas.findByRole('alert');
  if (probe.textContent !== '1' || canvasElement.querySelector('[data-spec-id]')) {
    throw new Error(
      'List must preserve protection when entering shared failed cache without refetch',
    );
  }
};

export const PickerFirstWrongCollection: Story = {
  args: { path: '/specs/admission?collection=current', catalogueFailure: 'wrong-collection' },
  tags: ['integration'],
  play: pickerFirstFailurePlay,
};
export const PickerFirstInvalidProgress: Story = {
  args: { path: '/specs/admission?collection=current', catalogueFailure: 'invalid-progress' },
  tags: ['integration'],
  play: pickerFirstFailurePlay,
};

export const Specs: Story = {
  tags: ['visual'],
  parameters: { chromatic: { disableSnapshot: false } },
};
// Compare identical routed product fixtures, not a mock of the shell. Only these ambient stories
// multiply the ambient modes; the rest of the catalog retains its existing snapshot policy.
const ambientModes = (viewport: { width: number; height: number }) => ({
  'ambient-current': { theme: 'dark', ambient: 'current', workspace: 'balanced', viewport },
  'ambient-current-light': { theme: 'light', ambient: 'current', workspace: 'balanced', viewport },
  'ambient-ribbon-dark': {
    theme: 'dark',
    ambient: 'ribbon-mesh',
    workspace: 'balanced',
    viewport,
  },
  'ambient-ribbon-light': {
    theme: 'light',
    ambient: 'ribbon-mesh',
    workspace: 'balanced',
    viewport,
  },
  'ambient-ribbon-soft-dark': {
    theme: 'dark',
    ambient: 'ribbon-mesh-soft',
    workspace: 'balanced',
    viewport,
  },
  'ambient-ribbon-soft-light': {
    theme: 'light',
    ambient: 'ribbon-mesh-soft',
    workspace: 'balanced',
    viewport,
  },
  'ambient-ribbon-frosted-dark': {
    theme: 'dark',
    ambient: 'ribbon-mesh-frosted',
    workspace: 'balanced',
    viewport,
  },
  'ambient-ribbon-frosted-light': {
    theme: 'light',
    ambient: 'ribbon-mesh-frosted',
    workspace: 'balanced',
    viewport,
  },
  'ambient-ribbon-smoked-dark': {
    theme: 'dark',
    ambient: 'ribbon-mesh-smoked',
    workspace: 'balanced',
    viewport,
  },
  'ambient-ribbon-smoked-light': {
    theme: 'light',
    ambient: 'ribbon-mesh-smoked',
    workspace: 'balanced',
    viewport,
  },
  'ambient-deep-graphite': {
    theme: 'dark',
    ambient: 'deep-graphite',
    workspace: 'balanced',
    viewport,
  },
  'ambient-carbon-relief': {
    theme: 'dark',
    ambient: 'carbon-relief',
    workspace: 'balanced',
    viewport,
  },
  'ambient-satin-fold': { theme: 'dark', ambient: 'satin-fold', workspace: 'balanced', viewport },
  'ambient-svg-topography': {
    theme: 'dark',
    ambient: 'svg-topography',
    workspace: 'balanced',
    viewport,
  },
});

export const AmbientOverview: Story = {
  args: { path: '/specs/admission?collection=current' },
  tags: ['visual'],
  parameters: {
    chromatic: {
      disableSnapshot: false,
      cropToViewport: true,
      modes: {
        ...ambientModes({ width: 1440, height: 900 }),
        'ribbon-frosted-dark-no-sidebar-glass': {
          theme: 'dark',
          ambient: 'ribbon-mesh-frosted-plain',
          workspace: 'balanced',
          viewport: { width: 1440, height: 900 },
        },
        'ribbon-frosted-light-no-sidebar-glass': {
          theme: 'light',
          ambient: 'ribbon-mesh-frosted-plain',
          workspace: 'balanced',
          viewport: { width: 1440, height: 900 },
        },
        'ribbon-dark-clear': {
          theme: 'dark',
          ambient: 'ribbon-mesh',
          workspace: 'clear',
          viewport: { width: 1440, height: 900 },
        },
        'ribbon-light-clear': {
          theme: 'light',
          ambient: 'ribbon-mesh',
          workspace: 'clear',
          viewport: { width: 1440, height: 900 },
        },
        'svg-topography-clear': {
          theme: 'dark',
          ambient: 'svg-topography',
          workspace: 'clear',
          viewport: { width: 1440, height: 900 },
        },
        'svg-topography-solid': {
          theme: 'dark',
          ambient: 'svg-topography',
          workspace: 'solid',
          viewport: { width: 1440, height: 900 },
        },
        'carbon-clear': {
          theme: 'dark',
          ambient: 'carbon-relief',
          workspace: 'clear',
          viewport: { width: 1440, height: 900 },
        },
        'carbon-dense': {
          theme: 'dark',
          ambient: 'carbon-relief',
          workspace: 'dense',
          viewport: { width: 1440, height: 900 },
        },
      },
    },
  },
  play: async ({ canvas }) => {
    await canvas.findByRole('heading', {
      name: 'Deterministic admission and execution boundaries',
      level: 1,
    });
  },
};

export const AmbientMobileOverview: Story = {
  ...AmbientOverview,
  globals: { viewport: { value: 'mobile1', isRotated: false } },
  parameters: {
    chromatic: {
      disableSnapshot: false,
      cropToViewport: true,
      modes: ambientModes({ width: 390, height: 844 }),
    },
  },
};

export const AmbientMobileDrawer: Story = {
  args: AmbientOverview.args,
  globals: { viewport: { value: 'mobile1', isRotated: false } },
  tags: ['visual'],
  parameters: {
    chromatic: {
      disableSnapshot: false,
      cropToViewport: true,
      modes: ambientModes({ width: 390, height: 844 }),
    },
  },
  play: async ({ canvas, canvasElement, userEvent }) => {
    await userEvent.click(await canvas.findByRole('button', { name: 'Open navigation' }));
    await waitFor(
      () => canvasElement.ownerDocument.querySelector('.drawer-panel[data-state="open"]'),
      'Ambient comparison requires the open navigation drawer.',
    );
  },
};

export const Default: Story = {
  args: { path: '/ui-playground' },
  argTypes: {
    authMode: {
      control: 'select',
      options: [
        'local',
        'required',
        'authenticated',
        'authenticated-refresh-failure',
        'unavailable',
      ],
    },
    locale: { control: 'inline-radio', options: ['en', 'pl'] },
    path: {
      control: 'select',
      options: ['/', '/ui-playground', '/login', '/specs/admission?collection=current'],
    },
    specsStatus: { control: 'inline-radio', options: [undefined, 401, 403] },
    navigationScenario: {
      control: 'select',
      options: [
        undefined,
        'attention',
        'partial',
        'stale',
        'stale-keyed',
        'context-failed',
        'unavailable',
        'long',
        'identity',
        'revoked',
      ],
    },
  },
};
export const AuthenticationRequired: Story = { tags: ['contract'], args: { authMode: 'required' } };
export const AlreadyAuthenticatedLogin: Story = {
  tags: ['contract'],
  args: { authMode: 'authenticated', path: '/login' },
};
export const RuntimeUnavailable: Story = { tags: ['contract'], args: { authMode: 'unavailable' } };
export const SpecsSessionExpired: Story = {
  tags: ['integration'],
  args: { authMode: 'authenticated', specsStatus: 401 },
  play: async ({ canvas, canvasElement }) => {
    await canvas.findByRole('heading', { name: 'Welcome back' });
    if (canvas.queryByText('Specifications are unavailable')) {
      throw new Error('401 must enter authentication, not generic unavailability.');
    }

    if (canvasElement.querySelector('[data-product-navigation-header]')) {
      throw new Error('Authentication must be outside AppShell.');
    }
  },
};
export const SpecsForbidden: Story = {
  tags: ['integration'],
  args: { authMode: 'authenticated', specsStatus: 403 },
  play: async ({ canvas, canvasElement }) => {
    await canvas.findByRole('heading', { name: 'Access denied' });
    if (
      canvas.queryByText('Welcome back') ||
      canvas.queryByText('Specifications are unavailable')
    ) {
      throw new Error('403 must be a distinct forbidden state.');
    }

    if (canvasElement.querySelector('[data-product-navigation-header]')) {
      throw new Error('Forbidden state must be outside AppShell.');
    }
  },
};
export const Polish: Story = { tags: ['contract'], args: { locale: 'pl' } };
export const LocalAccount: Story = {
  tags: ['integration'],
  args: { authMode: 'local' },
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(await canvas.findByRole('button', { name: /Local User/ }));
    const accountMenu = await waitFor(
      () => document.querySelector<HTMLElement>('[role="menu"][aria-label="User menu"]'),
      'Local account menu should open.',
    );
    if (accountMenu.textContent?.includes('Sign out')) {
      throw new Error('Trusted local mode must not expose a meaningless sign-out action.');
    }

    await userEvent.keyboard('{Escape}');
  },
};

export const AuthenticatedAccount: Story = {
  tags: ['integration'],
  args: { authMode: 'authenticated' },
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(await canvas.findByRole('button', { name: /Demo/ }));
    const accountMenu = await waitFor(
      () => document.querySelector<HTMLElement>('[role="menu"][aria-label="User menu"]'),
      'Authenticated account menu should open.',
    );
    if (!accountMenu.textContent?.includes('Sign out')) {
      throw new Error('Authenticated account menu should expose sign out.');
    }

    const radioGroups = [...accountMenu.querySelectorAll('[role="group"]')].map(
      (group) => group.querySelectorAll('[role="menuitemradio"]').length,
    );
    if (radioGroups.join() !== '2,3') {
      throw new Error(
        'Account menu should expose the language choices, then Light, Dark and System, as radio items.',
      );
    }

    await userEvent.keyboard('{Escape}');
  },
};

export const LogoutSuccess: Story = {
  tags: ['integration'],
  args: { authMode: 'authenticated' },
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(await canvas.findByRole('button', { name: /Demo/ }));
    const signOut = await waitFor(
      () =>
        [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((item) =>
          item.textContent?.includes('Sign out'),
        ) ?? null,
      'Authenticated account menu should expose sign out.',
    );
    await userEvent.click(signOut);
    await canvas.findByRole('heading', { name: 'Welcome back' });
  },
};

export const LogoutRefreshFailure: Story = {
  tags: ['integration'],
  args: { authMode: 'authenticated-refresh-failure' },
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(await canvas.findByRole('button', { name: /Demo/ }));
    const signOut = await waitFor(
      () =>
        [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((item) =>
          item.textContent?.includes('Sign out'),
        ) ?? null,
      'Authenticated account menu should expose sign out.',
    );
    await userEvent.click(signOut);
    await canvas.findByRole('heading', { name: 'Unable to connect' });
  },
};

export const Navigation: Story = {
  tags: ['integration'],
  play: async ({ canvas, canvasElement, userEvent }) => {
    const rowLink = await canvas.findByRole('link', {
      name: 'Open specification: Deterministic admission and execution boundaries',
    });
    if (rowLink.getAttribute('href') !== '/specs/admission?collection=current') {
      throw new Error('Production row must expose a stable owning Specification href.');
    }

    const nav = canvasElement.querySelector('nav[aria-label="Product navigation"]');
    if (nav?.textContent?.includes('UI Playground')) {
      throw new Error('Development surfaces must not be in product navigation.');
    }

    const pr = canvas.getByRole('link', {
      name: /PR #27: Open pull request/,
    });
    if (rowLink.contains(pr) || pr.getAttribute('href') !== 'https://example.test/pull/27') {
      throw new Error('PR must remain a separate sibling destination.');
    }

    await userEvent.click(rowLink);
    await canvas.findByRole('heading', {
      name: 'Deterministic admission and execution boundaries',
      level: 1,
    });
    await canvas.findByRole('heading', {
      name: 'Deterministic admission and execution boundaries',
      level: 1,
    });
    const back = canvas.getByRole('link', { name: 'All specifications' });
    if (back.getAttribute('href') !== '/?collection=current') {
      throw new Error('Specification Back must preserve Current collection.');
    }

    await userEvent.click(back);
    // A row has no actions menu: it is one target, the whole row opens the specification.
    if (canvas.queryByRole('button', { name: /^Specification actions: / })) {
      throw new Error('A row without contextual actions must not offer an actions menu.');
    }

    await userEvent.click(await canvas.findByRole('radio', { name: 'Archive' }));
    const archive = await canvas.findByRole('link', {
      name: 'Open specification: Canonical Session, Turn and Work model',
    });
    if (archive.getAttribute('href') !== '/specs/archive-0?collection=archive') {
      throw new Error('Archive must navigate to its own Specification with return context.');
    }

    await userEvent.click(archive);
    await canvas.findByRole('heading', {
      name: 'Canonical Session, Turn and Work model',
      level: 1,
    });
    await userEvent.click(canvas.getByRole('link', { name: 'All specifications' }));
    const selected = await canvas.findByRole('radio', { name: 'Archive' });
    if (selected.getAttribute('aria-checked') !== 'true') {
      throw new Error('Returning from Archive Specification must restore Archive.');
    }
  },
};

function assertSpecificationNavigation(
  navigation: HTMLElement,
  specId: string,
  activeDestination: string | null,
  collection: 'current' | 'archive' = 'current',
) {
  const destinations = [
    `/specs/${specId}`,
    `/specs/${specId}/sessions`,
    `/specs/${specId}/documents`,
    `/specs/${specId}/changes`,
    `/specs/${specId}/repository`,
  ];
  const links = [...navigation.querySelectorAll<HTMLAnchorElement>('a[href]')];
  if (navigation.querySelector('[data-navigation-depth="2"]')) {
    throw new Error('Context views must be flat.');
  }

  const viewLinks = links.filter((link) =>
    new URL(link.href).pathname.startsWith(`/specs/${specId}`),
  );
  if (new URL(viewLinks[0]!.href).pathname !== destinations[0]) {
    throw new Error('Overview must lead the context.');
  }

  for (const route of destinations) {
    const link = links.find((item) => new URL(item.href).pathname === route);
    if (!link) {
      throw new Error(`Missing specification destination ${route}`);
    }

    if (new URL(link.href).searchParams.get('collection') !== collection) {
      throw new Error(`Navigation did not preserve collection for ${route}`);
    }

    const state = link.closest('[data-navigation-state]')?.getAttribute('data-navigation-state');
    if (state !== (route === activeDestination ? 'active' : 'none')) {
      throw new Error(`Unexpected navigation state ${state} for ${route}`);
    }
  }
}

export const NavigationSpecificationActive: Story = {
  args: { path: '/specs/admission?collection=current' },
  tags: ['integration'],
  play: async ({ canvas, userEvent }) => {
    const nav = await canvas.findByRole('navigation', { name: 'Product navigation' });
    assertSpecificationNavigation(nav, 'admission', '/specs/admission');
    const switcher = canvas.getByRole('button', {
      name: /Current specification Deterministic admission/,
    });
    await userEvent.click(switcher);
    await userEvent.keyboard('{Escape}');
    assertSpecificationNavigation(nav, 'admission', '/specs/admission');
  },
};

export const NavigationDocumentDetailActive: Story = {
  args: { path: '/specs/admission/documents/spec?collection=current' },
  tags: ['integration'],
  play: async ({ canvas }) => {
    const nav = await canvas.findByRole('navigation', { name: 'Product navigation' });
    assertSpecificationNavigation(nav, 'admission', '/specs/admission/documents');
    const title = await canvas.findByRole('heading', { name: 'Documents', level: 1 });
    if (title.closest('[data-workspace-active="true"]')?.querySelectorAll('h1').length !== 1) {
      throw new Error(
        'Documents workspace must have one view-owned H1; the open document and embedded Markdown headings are subordinate.',
      );
    }
  },
};

export const NavigationFullTaskAncestor: Story = {
  args: { path: '/specs/admission/tasks/TASK-03?collection=current' },
  tags: ['integration'],
  play: async ({ canvas }) => {
    const nav = await canvas.findByRole('navigation', { name: 'Product navigation' });
    assertSpecificationNavigation(nav, 'admission', null);
  },
};

export const NavigationLongTaskBreadcrumb: Story = {
  args: { path: '/specs/admission/tasks/TASK-03?collection=current', navigationScenario: 'long' },
  tags: ['integration'],
  play: async ({ canvas, userEvent }) => {
    await settleViewport(900, 900);
    await canvas.findByRole('heading', { name: longTaskTitle, level: 1 });
    const location = await canvas.findByRole('navigation', { name: 'Application location' });
    // The trail names a Task page by its type, never its long key or its title (the body's h1
    // carries the title once: interaction-model.md "Page identity").
    if (location.querySelector('[aria-current="page"]')?.textContent !== 'Task') {
      throw new Error('The current breadcrumb must name the page as a Task.');
    }

    const back = Array.from(location.querySelectorAll('a')).find(
      (link) => link.textContent === 'Tasks',
    );
    if (!back) {
      throw new Error('A long Task title must keep the parent Tasks breadcrumb.');
    }

    await userEvent.click(back);
    await canvas.findByRole('heading', { name: 'Tasks', level: 1 });
  },
};

export const NavigationSessionsActive: Story = {
  args: { path: '/specs/admission/sessions?collection=current' },
  tags: ['integration'],
  play: async ({ canvas }) => {
    const nav = await canvas.findByRole('navigation', { name: 'Product navigation' });
    assertSpecificationNavigation(nav, 'admission', '/specs/admission/sessions');
  },
};
export const NavigationAttention: Story = {
  args: { path: '/specs/admission?collection=current', navigationScenario: 'attention' },
  tags: ['integration'],
  play: async ({ canvas, userEvent }) => {
    const disclosure = await canvas.findByRole('button', { name: 'Collapse active sessions' });
    const panel = document.getElementById(disclosure.getAttribute('aria-controls')!);
    if (panel?.querySelectorAll('[data-session-navigation-entry]').length !== 3) {
      throw new Error('Preview must bound references at three.');
    }

    await userEvent.click(disclosure);
    await userEvent.click(canvas.getByRole('link', { name: 'Documents' }));
    await canvas.findByRole('heading', { name: 'Documents', level: 1 });
    if (
      canvas
        .getByRole('button', { name: 'Expand active sessions' })
        .getAttribute('aria-expanded') !== 'false'
    ) {
      throw new Error('Manual choice must survive a route change.');
    }
  },
};
export const NavigationPartial: Story = {
  args: { path: '/specs/admission?collection=current', navigationScenario: 'partial' },
  tags: ['integration'],
  play: async ({ canvas }) => {
    await canvas.findAllByText('Activity is partially available');
    if (
      canvas
        .getByRole('button', { name: 'Expand active sessions' })
        .getAttribute('aria-expanded') !== 'false'
    ) {
      throw new Error('Partial data must not auto-expand.');
    }
  },
};
export const NavigationStale: Story = {
  args: { path: '/specs/admission?collection=current', navigationScenario: 'stale' },
  tags: ['integration'],
};
export const NavigationUnavailable: Story = {
  args: { path: '/specs/admission?collection=current', navigationScenario: 'unavailable' },
  tags: ['integration'],
};
export const NavigationLongNames: Story = {
  args: { path: '/specs/admission?collection=current', navigationScenario: 'long' },
  tags: ['integration'],
  play: async ({ canvas }) => {
    // The accessible name keeps the complete title when the visible label is clamped.
    const trigger = await canvas.findByRole('button', {
      name: /Current specification Very long specification identity.*repository boundaries/,
    });
    const name = trigger.querySelector<HTMLElement>('[data-context-switcher-name="wrap"]');
    await waitFor(() => {
      if (!name || name.scrollWidth > name.clientWidth) {
        return null;
      }

      const lineHeight = Number.parseFloat(getComputedStyle(name).lineHeight);

      return name.clientHeight > lineHeight &&
        name.clientHeight <= 3 * lineHeight + 1 &&
        name.scrollHeight > name.clientHeight
        ? name
        : null;
    }, 'Long title must use at most three lines and clip only vertically');
  },
};
export const NavigationLongNamesNarrow: Story = {
  args: NavigationLongNames.args,
  globals: { viewport: { value: 'mobile1', isRotated: false } },
  tags: ['integration'],
  play: async ({ canvas, canvasElement, userEvent }) => {
    await userEvent.click(await canvas.findByRole('button', { name: 'Open navigation' }));
    const doc = canvasElement.ownerDocument;
    const trigger = await waitFor(
      () =>
        doc.querySelector<HTMLButtonElement>(
          '.drawer-panel[data-state="open"] button:has([data-context-switcher-name="wrap"])',
        ),
      'The Specification switcher must be available in the drawer',
    );
    const name = trigger.querySelector<HTMLElement>('[data-context-switcher-name="wrap"]')!;
    const lineHeight = Number.parseFloat(getComputedStyle(name).lineHeight);
    if (name.clientHeight > 3 * lineHeight + 1 || name.scrollHeight <= name.clientHeight) {
      throw new Error('The drawer title must fit in three visible lines');
    }

    await userEvent.click(trigger);
    await waitFor(
      () =>
        Array.from(doc.querySelectorAll('[role="option"][aria-selected="true"]')).find((option) =>
          option.textContent?.includes('repository boundaries'),
        ),
      'The selected option must retain the full title',
    );
    await userEvent.keyboard('{Escape}{Escape}');
  },
};
export const NavigationIdentity: Story = {
  args: { path: '/specs/admission?collection=current', navigationScenario: 'identity' },
  tags: ['integration'],
};
export const NavigationSwitcherInteractions: Story = {
  args: {
    path: '/specs/admission/documents/spec?collection=current',
    navigationScenario: 'identity',
  },
  tags: ['integration'],
  play: async ({ canvas, canvasElement, userEvent }) => {
    await canvas.findByRole('heading', { name: 'Documents', level: 1 });
    const doc = canvasElement.ownerDocument;
    const trigger = canvas.getByRole('button', {
      name: /Current specification Deterministic admission/,
    });
    const name = trigger.querySelector('.text-title-sm');
    if (!name) {
      throw new Error('Identity title missing');
    }

    await userEvent.click(name);
    const current = await waitFor(
      () => doc.querySelector<HTMLButtonElement>('[role="option"][aria-selected="true"]'),
      'Name click must open current option',
    );
    await userEvent.click(current);
    await waitFor(
      () => !doc.querySelector('.popover-content[data-state="open"]') || null,
      'Current choice must close picker',
    );
    if (!canvas.queryByRole('heading', { name: 'Documents', level: 1 })) {
      throw new Error('Current choice must not reset the detail route');
    }

    const icon = trigger.querySelector('[data-context-switcher-icon]');
    if (!icon) {
      throw new Error('Switcher glyph missing');
    }

    await userEvent.click(icon);
    const search = await waitFor(
      () => doc.querySelector<HTMLInputElement>('input[aria-label="Search title or ID"]'),
      'Icon click must open search',
    );
    await userEvent.type(search, 'RT-1235');
    await waitFor(
      () =>
        doc.querySelector('[role="option"]')?.textContent?.includes('Runtime authorization') ??
        false,
      'Display-key search must find the authorized specification',
    );
    await userEvent.keyboard('{Escape}');
    await waitFor(
      () => !doc.querySelector('.popover-content[data-state="open"]') || null,
      'Escape closes picker',
    );
    await waitFor(
      () => (doc.activeElement === trigger ? trigger : null),
      'Dismissal restores trigger focus',
    );
    await userEvent.keyboard('{Enter}');
    const titleSearch = await waitFor(
      () => doc.querySelector<HTMLInputElement>('input[aria-label="Search title or ID"]'),
      'Enter opens picker',
    );
    await userEvent.type(titleSearch, 'runtime');
    await userEvent.keyboard('{ArrowDown}{Enter}');
    await canvas.findByRole('button', {
      name: /Current specification Runtime authorization and project access policy/,
    });
    await canvas.findByRole('heading', { name: 'Documents', level: 1 });
    const nav = canvas.getByRole('navigation', { name: 'Product navigation' });
    assertSpecificationNavigation(nav, 'security', '/specs/security/documents');
  },
};
export const NavigationUnknownContext: Story = {
  args: { path: '/specs/admission/documents/spec?collection=current', integrationDto: true },
  tags: ['integration'],
};
export const NavigationRevoked: Story = {
  args: { path: '/specs/admission?collection=current', navigationScenario: 'revoked' },
  tags: ['integration'],
  play: async ({ canvas }) => {
    const nav = await canvas.findByRole('navigation', { name: 'Product navigation' });
    if (
      nav.querySelector('[data-session-navigation-entry]') ||
      nav.textContent?.includes('Review · TASK-03')
    ) {
      throw new Error('Revocation must suppress retained identity/activity');
    }
  },
};
export const NavigationCancelled: Story = {
  args: { path: '/specs/admission?collection=current', cancelNavigation: true },
  globals: { viewport: { value: 'mobile1', isRotated: false } },
  tags: ['integration'],
  play: async ({ canvas, canvasElement, userEvent }) => {
    const opener = await canvas.findByRole('button', { name: 'Open navigation' });
    await userEvent.click(opener);
    const doc = canvasElement.ownerDocument;
    const nav = await waitFor(
      () => doc.querySelector<HTMLElement>('nav[aria-label="Product navigation"]'),
      'Drawer should open',
    );
    const documents = [...nav.querySelectorAll('a')].find(
      (link) => link.textContent === 'Documents',
    )!;
    await userEvent.click(documents);
    await new Promise<void>((resolve) =>
      requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
    );
    if (!doc.querySelector('.drawer-panel[data-state="open"]')) {
      throw new Error('Cancelled route must retain Drawer');
    }

    const trigger = [...nav.querySelectorAll<HTMLButtonElement>('button')].find(
      (button) => button.getAttribute('aria-description') === 'Change specification',
    )!;
    await userEvent.click(trigger);
    const option = await waitFor(
      () =>
        [...doc.querySelectorAll<HTMLButtonElement>('[role="option"]')].find(
          (button) => button.getAttribute('aria-selected') === 'false',
        ),
      'Picker should load alternatives',
    );
    if (!option) {
      throw new Error('Picker must expose an alternative');
    }

    await userEvent.click(option);
    await new Promise<void>((resolve) =>
      requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
    );
    if (!doc.querySelector('.popover-content[data-state="open"]')) {
      throw new Error('Cancelled switch must retain picker');
    }

    await userEvent.keyboard('{Escape}');
    await waitFor(
      () => !doc.querySelector('.popover-content[data-state="open"]') || null,
      'Picker must close independently',
    );
    await waitFor(
      () => (doc.activeElement === trigger ? trigger : null),
      'Picker dismissal must restore its trigger',
    );
    await userEvent.keyboard('{Escape}');
    await waitFor(
      () => !doc.querySelector('.drawer-panel[data-state="open"]') || null,
      'Drawer must dismiss',
    );
    await waitFor(
      () => (doc.activeElement === opener ? opener : null),
      'Drawer dismissal must restore its actual opener',
    );
  },
};

export const QueryNavigationPreservesFocus: Story = {
  args: { path: '/?collection=current' },
  tags: ['integration'],
  play: async ({ canvas, canvasElement, userEvent }) => {
    const archive = await canvas.findByRole('radio', { name: 'Archive' });
    await userEvent.click(archive);
    await waitFor(
      () => (archive.getAttribute('aria-checked') === 'true' ? archive : null),
      'Archive query must commit',
    );
    await new Promise<void>((resolve) =>
      requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
    );
    if (canvasElement.ownerDocument.activeElement !== archive) {
      throw new Error('Query-only navigation must preserve the collection control focus');
    }
  },
};

export const CurrentPickerKeepsView: Story = {
  args: { path: '/specs/admission/documents?collection=archive' },
  tags: ['integration'],
  play: async ({ canvas, canvasElement, userEvent }) => {
    const trigger = await canvas.findByRole('button', { name: /Current specification/ });
    await userEvent.click(trigger);
    const doc = canvasElement.ownerDocument;
    const selected = await waitFor(
      () => doc.querySelector<HTMLButtonElement>('[role="option"][aria-selected="true"]'),
      'Current specification must be selected',
    );
    await userEvent.click(selected);
    await waitFor(
      () =>
        !doc.querySelector('.popover-content[data-state="open"]') && doc.activeElement === trigger
          ? trigger
          : null,
      'Selecting current identity dismisses and restores trigger',
    );
    await canvas.findByRole('heading', { name: 'Documents', level: 1 });
    if (!canvas.queryByRole('link', { name: 'Specifications' })) {
      throw new Error('Routed breadcrumb must remain available');
    }
  },
};

export const PickerFailureResetsOnOpen: Story = {
  args: { path: '/specs/admission?collection=current', navigationFailure: true },
  tags: ['integration'],
  play: async ({ canvas, canvasElement, userEvent }) => {
    const trigger = await canvas.findByRole('button', { name: /Current specification/ });
    await userEvent.click(trigger);
    const doc = canvasElement.ownerDocument;
    const alternative = await waitFor(
      () => doc.querySelector<HTMLButtonElement>('[role="option"][aria-selected="false"]'),
      'Picker alternatives must load',
    );
    await userEvent.click(alternative);
    await waitFor(() => doc.querySelector('[role="alert"]'), 'Failed navigation must be announced');
    await userEvent.keyboard('{Escape}');
    await waitFor(
      () => (!doc.querySelector('.popover-content[data-state="open"]') ? true : null),
      'Picker closes after failure',
    );
    await userEvent.click(trigger);
    await waitFor(
      () => (doc.querySelector('.popover-content[data-state="open"]') ? true : null),
      'Picker reopens',
    );
    if (doc.querySelector('.popover-content[data-state="open"] [role="alert"]')) {
      throw new Error('Previous navigation failure must reset on open');
    }

    await userEvent.keyboard('{Escape}');
  },
};

export const DrawerRouteCommitFocus: Story = {
  args: { path: '/specs/admission?collection=current' },
  globals: { viewport: { value: 'mobile1', isRotated: false } },
  tags: ['integration'],
  play: async ({ canvas, canvasElement, userEvent }) => {
    await userEvent.click(await canvas.findByRole('button', { name: 'Open navigation' }));
    const doc = canvasElement.ownerDocument;
    const link = await waitFor(
      () =>
        doc.querySelector<HTMLAnchorElement>(
          'nav a[href="/specs/admission/documents?collection=current"]',
        ),
      'Drawer Documents destination must exist',
    );
    await userEvent.click(link);
    const heading = await canvas.findByRole('heading', { name: 'Documents', level: 1 });
    await waitFor(
      () =>
        !doc.querySelector('.drawer-panel[data-state="open"]') && doc.activeElement === heading
          ? heading
          : null,
      'Committed Drawer navigation must close and focus view H1',
    );
  },
};

export const NavigationChangesActive: Story = {
  args: { path: '/specs/admission/changes?collection=current&source=base' },
  tags: ['integration'],
  play: async ({ canvas }) => {
    const nav = await canvas.findByRole('navigation', { name: 'Product navigation' });
    assertSpecificationNavigation(nav, 'admission', '/specs/admission/changes');
  },
};

export const NavigationRepositoryActive: Story = {
  args: { path: '/specs/admission/repository?collection=current' },
  tags: ['integration'],
  play: async ({ canvas }) => {
    const nav = await canvas.findByRole('navigation', { name: 'Product navigation' });
    assertSpecificationNavigation(nav, 'admission', '/specs/admission/repository');
  },
};

export const NavigationArchiveSpecification: Story = {
  args: { path: '/specs/archive-0?collection=archive' },
  tags: ['integration'],
  play: async ({ canvas }) => {
    const nav = await canvas.findByRole('navigation', { name: 'Product navigation' });
    assertSpecificationNavigation(nav, 'archive-0', '/specs/archive-0', 'archive');
  },
};

export const MobileNavigation: Story = {
  tags: ['integration'],
  globals: { viewport: { value: 'mobile1', isRotated: false } },
  play: async ({ canvas, canvasElement, userEvent }) => {
    await userEvent.click(await canvas.findByRole('button', { name: 'Open navigation' }));
    const navigation = await waitFor(
      () =>
        canvasElement.ownerDocument.querySelector<HTMLElement>(
          'nav[aria-label="Product navigation"]',
        ),
      'Opening compact navigation should mount the product navigation.',
    );
    if (
      !navigation.textContent?.includes('Specifications') ||
      navigation.textContent?.includes('UI Playground')
    ) {
      throw new Error('Compact product navigation should expose only implemented product areas.');
    }

    const accountTrigger = await waitFor(
      () =>
        [...canvasElement.ownerDocument.querySelectorAll<HTMLButtonElement>('button')].find(
          (button) => button.textContent?.includes('Local User'),
        ) ?? null,
      'Compact navigation should keep the account footer mounted.',
    );
    if (!accountTrigger) {
      throw new Error('Compact navigation account footer is missing.');
    }

    const specsLink = [...navigation.querySelectorAll<HTMLAnchorElement>('a')].find((link) =>
      link.textContent?.includes('Specifications'),
    );
    if (!specsLink) {
      throw new Error('Compact navigation should expose Specifications.');
    }

    await userEvent.click(specsLink);
    await waitFor(
      () =>
        !canvasElement.ownerDocument.querySelector(
          '.drawer-panel[data-side="left"][data-state="open"]',
        ),
      'Selecting a route should close compact navigation.',
    );
    await userEvent.click(
      await canvas.findByRole('link', {
        name: 'Open specification: Deterministic admission and execution boundaries',
      }),
    );
    await canvas.findByRole('heading', {
      name: 'Deterministic admission and execution boundaries',
      level: 1,
    });
    // Overview is a peer area: no Back in its body, the navigation trigger stays and the list is
    // reached from the navigation.
    if (canvasElement.querySelector('[data-flow-back]')) {
      throw new Error('A peer area must not show a Back in its body.');
    }

    await userEvent.click(await canvas.findByRole('button', { name: 'Open navigation' }));
    const reopened = await waitFor(
      () =>
        canvasElement.ownerDocument.querySelector<HTMLElement>(
          'nav[aria-label="Product navigation"]',
        ),
      'The navigation must reopen from the Overview.',
    );
    const list = [...reopened.querySelectorAll<HTMLAnchorElement>('a')].find(
      (link) => link.textContent?.trim() === 'Specifications',
    );
    if (!list) {
      throw new Error('The Specifications list stays reachable from the navigation.');
    }

    await userEvent.click(list);
    await canvas.findByRole('radio', { name: 'Current' });
  },
};

/**
 * Peer areas of a Specification on a phone: the header keeps the navigation trigger and the body
 * has no Back (interaction-model.md "Back and Close").
 */
const peerAreaHasNoBodyBack: Story['play'] = async ({ canvas, canvasElement }) => {
  await canvas.findByRole('button', { name: 'Open navigation' });
  // The screen has settled once its level-1 title is there (the Back would render with it).
  await canvas.findByRole('heading', { level: 1 });
  if (canvasElement.querySelector('[data-flow-back]')) {
    throw new Error('A peer area must not show a Back in its body.');
  }

  if (canvas.queryByRole('link', { name: /^Back to |All specifications|Specification overview/ })) {
    throw new Error('A peer area must not link back from its body.');
  }
};

/**
 * The Narrow header carries the Specification's key and the context notice in full (it wraps to a
 * second line, never cut off), since the body of a peer area has no context line.
 */
const narrowNoticeInFull =
  (notice: string, { key, lines = 1 }: { key?: string; lines?: 1 | 2 } = {}): Story['play'] =>
  async ({ canvas, canvasElement }) => {
    const status = await waitFor(
      () =>
        [
          ...canvasElement.querySelectorAll<HTMLElement>('[data-narrow-identity] [role="status"]'),
        ].find((element) => element.textContent === notice) ?? null,
      `The Narrow header must show "${notice}".`,
    );
    if (
      status.scrollHeight > status.clientHeight + 1 ||
      status.scrollWidth > status.clientWidth + 1
    ) {
      throw new Error('The context notice must not be cut off.');
    }

    // body-sm is 16 px per line; the 56 px header holds the 20 px title and two such lines.
    const shownLines = Math.round(status.getBoundingClientRect().height / 16);
    if (shownLines !== lines) {
      throw new Error(`The notice must take ${lines} line(s), not ${shownLines}.`);
    }

    const identity = status.closest<HTMLElement>('[data-narrow-identity]')!;
    if (identity.getBoundingClientRect().height > 56) {
      throw new Error('The header identity must fit the 56 px header.');
    }

    let box = identity.parentElement;
    while (box && getComputedStyle(box).overflow === 'visible') {
      box = box.parentElement;
    }

    const clipped = box?.getBoundingClientRect();
    const own = identity.getBoundingClientRect();
    if (clipped && (own.top < clipped.top - 0.5 || own.bottom > clipped.bottom + 0.5)) {
      throw new Error('The header box must not clip the identity.');
    }

    if (key) {
      await canvas.findByText(`· ${key}`);
    }
  };

export const NavigationStaleNarrow: Story = {
  tags: ['contract'],
  globals: { viewport: { value: 'mobile1', isRotated: false } },
  args: {
    path: '/specs/admission/sessions?collection=current',
    navigationScenario: 'stale-keyed',
    locale: 'pl',
  },
  play: narrowNoticeInFull('Kontekst może być nieaktualny', { key: 'ADM-7' }),
};
/** The longer notice next to header actions (Documents): it wraps to a second line, in full. */
export const NavigationUnavailableNarrow: Story = {
  tags: ['contract'],
  globals: { viewport: { value: 'mobile1', isRotated: false } },
  args: {
    path: '/specs/admission/documents?collection=current',
    navigationScenario: 'context-failed',
    locale: 'en',
  },
  play: narrowNoticeInFull("Couldn't load information about this specification.", { lines: 2 }),
};

export const PeerAreaSessionsNarrow: Story = {
  tags: ['contract'],
  globals: { viewport: { value: 'mobile1', isRotated: false } },
  args: { path: '/specs/admission/sessions?collection=current' },
  play: peerAreaHasNoBodyBack,
};
export const PeerAreaDocumentsNarrow: Story = {
  tags: ['contract'],
  globals: { viewport: { value: 'mobile1', isRotated: false } },
  args: { path: '/specs/admission/documents?collection=current' },
  play: peerAreaHasNoBodyBack,
};
export const PeerAreaChangesNarrow: Story = {
  tags: ['contract'],
  globals: { viewport: { value: 'mobile1', isRotated: false } },
  args: { path: '/specs/admission/changes?collection=current&source=base' },
  play: peerAreaHasNoBodyBack,
};

async function waitFor<T>(read: () => T | null | false, message: string): Promise<T> {
  for (let attempt = 0; attempt < 60; attempt += 1) {
    const result = read();
    if (result) {
      return result;
    }

    await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
  }

  throw new Error(message);
}

export const FigmaCapture: Story = {
  render: () => (
    <DesignCaptureProvider captureComponents={['SpecFlowApplicationShell']}>
      <RoutedApplication />
    </DesignCaptureProvider>
  ),
  tags: ['capture', '!autodocs'],
  parameters: {
    controls: { disable: true },
    designCapture: {
      component: 'SpecFlowApplicationShell',
      title: 'Nevo SpecFlow — Application shell',
      description: 'Desktop application shell with Specs selected',
      kind: 'screen',
      order: 200,
    },
  },
};

function storyAuthStore(mode: AuthMode) {
  if (mode === 'unavailable') {
    return createAuthStore(
      fakeApi({ getSession: () => Promise.reject(new Error('Runtime unavailable')) }),
    );
  }

  const session: AuthSessionResponse =
    mode === 'required'
      ? loginRequiredSession
      : mode === 'authenticated' || mode === 'authenticated-refresh-failure'
        ? authenticatedSession
        : localSession;

  return createAuthStore(
    fakeApi(
      mode === 'authenticated-refresh-failure'
        ? { getSession: () => Promise.reject(new Error('Runtime unavailable after logout')) }
        : undefined,
    ),
    session,
  );
}

const loginRequiredSession: AuthSessionResponse = {
  authenticationRequired: true,
  authenticated: false,
  loginMethods: {
    password: { enabled: true },
    oidc: [{ id: 'company', name: 'Company SSO' }],
  },
};

const authenticatedSession: AuthSessionResponse = {
  authenticationRequired: true,
  authenticated: true,
  user: { id: 'demo', name: 'Demo' },
  authenticatedWith: { kind: 'password' },
  loginMethods: { password: { enabled: true }, oidc: [] },
};

const localSession: AuthSessionResponse = {
  authenticationRequired: false,
  authenticated: false,
  user: { id: 'local-user', name: 'Local User' },
  loginMethods: { password: { enabled: false }, oidc: [] },
};

function fakeApi(overrides: Partial<AuthApi> = {}): AuthApi {
  return {
    getSession: () => Promise.resolve(loginRequiredSession),
    loginWithPassword: () => Promise.reject(new Error('not configured')),
    startOidc: () => Promise.reject(new Error('not configured')),
    logout: () => Promise.resolve(),
    ...overrides,
  };
}

export const FigmaCaptureContract: Story = {
  render: () => (
    <DesignCaptureProvider captureComponents={['SpecFlowApplicationShell']}>
      <RoutedApplication />
    </DesignCaptureProvider>
  ),
  tags: ['contract', '!autodocs'],
  play: async ({ canvasElement }) => {
    const accountTrigger = await waitFor(
      () => canvasElement.querySelector<HTMLElement>('[data-design-layer="account-trigger"]'),
      'Application shell capture should include the account trigger design layer.',
    );
    const header = canvasElement.querySelector<HTMLElement>(
      '[data-product-navigation-header="true"]',
    );
    if (!header) {
      throw new Error('Desktop product navigation header must be present.');
    }

    if (Number.parseFloat(getComputedStyle(header).paddingTop) < 20) {
      throw new Error('Desktop product navigation header should retain the CRM-standard top gap.');
    }

    const footer = canvasElement.querySelector<HTMLElement>(
      '[data-product-navigation-footer="true"]',
    );
    if (!footer) {
      throw new Error('Desktop account footer must be present.');
    }

    if (!footer.contains(accountTrigger)) {
      throw new Error('Account trigger must remain inside the fixed navigation footer.');
    }

    const navigation = canvasElement.querySelector<HTMLElement>(
      '[data-app-shell-region="navigation"]',
    );
    if (!navigation) {
      throw new Error('Desktop application shell navigation must be present.');
    }

    const visibleBottomGap =
      navigation.getBoundingClientRect().bottom - accountTrigger.getBoundingClientRect().bottom;
    // The shell footer's own padding (one token for every bottom bar of the shell, 10px).
    const footerPadding =
      Number.parseFloat(
        getComputedStyle(document.documentElement).getPropertyValue(
          '--spacing-shell-footer-padding',
        ),
      ) * Number.parseFloat(getComputedStyle(document.documentElement).fontSize);
    if (Math.abs(visibleBottomGap - footerPadding) > 2) {
      throw new Error(
        `Desktop account trigger should keep the shell footer padding (${footerPadding}px) below it; received ${visibleBottomGap}px.`,
      );
    }

    if (getComputedStyle(accountTrigger).alignItems !== 'center') {
      throw new Error('Account avatar, label, and chevron must remain vertically centered.');
    }
  },
};
