import { createContext, useContext, useMemo, useState, type ReactNode } from 'react';
import { QueryClientProvider } from '@tanstack/react-query';
import {
  Outlet,
  RouterProvider,
  createMemoryHistory,
  createRootRouteWithContext,
  createRoute,
  createRouter,
} from '@tanstack/react-router';
import { AppShell, SideNavigation, type NavigationAdapter, type NavigationNode } from '@nevo/ui';
import type { CheckoutGitState } from '@nevo/specflow-contracts/documents';
import type { WorkflowActionProjection } from '@nevo/specflow-contracts/workflow';
import { ApiError } from '../../api';
import { createAuthStore } from '../../auth/store';
import { createSpecFlowQueryClient } from '../../app/queryClient';
import type { SpecFlowRouterContext } from '../../app/router/root';
import { builtInUiModuleRegistry } from '../../app/ui-modules/builtInUiModules';
import { UiModulesProvider } from '../../app/ui-modules/UiModulesProvider';
import type { AppLocale } from '../../i18n';
import { StoryLocalization } from '../../i18n/StoryLocalization';
import { createSpecFlowAppServices } from '../../services';
import { defaultNevoBrand } from '../../brand';
import { createFixtureSpecsOverviewApi } from '../../../test-support/specs/overview/api';
import { createFixtureAgentNotesApi } from '../../features/notes/page/noteEntries.stories-support';
import {
  claudeDescriptor,
  codexDescriptor,
} from '../../features/sessions/start/catalogue/providerDescriptors.stories-support';
import {
  authoringApi,
  taskDocumentApi,
} from '../../features/tasks/pages/ProjectTaskAuthoring.stories-support';
import { agentOptions } from '../../features/tasks/execution/agent/agentStart.stories-support';
import {
  notesOf,
  SPEC_ID,
  SPEC_TITLE,
  specProjectionOf,
  workspaceOf,
  type SpecScenario,
} from './fixtures.stories-support';

/*
 * PRESENTATION MOCK ONLY. The real AppShell, its navigation geometry and the real feature components
 * over a small in-memory Router whose context carries faked Runtime ports (the same injection as
 * the routed stories: `createSpecFlowAppServices` overrides). Only the mock's own composition is
 * rendered at the route; nothing here is production behaviour.
 */

export type GitCase = 'clean' | 'dirty' | 'commit-failed';

export interface MockServicesOptions {
  readonly scenario: SpecScenario;
  /** The focus Task's workflow projection (the Task page reads it). */
  readonly taskProjection?: () => WorkflowActionProjection;
  readonly git?: GitCase;
}

const never = () => new Promise<never>(() => undefined);

/**
 * The providers as this project has them (v2, M1): Claude Code offers Opus 5.5 — the model every
 * Session and result of the fixture names — and Sonnet; Codex offers no model choice (GPT-5.5).
 */
const providers = [
  {
    ...claudeDescriptor,
    title: 'Claude Code',
    models: [
      { modelId: 'claude-opus-5-5', title: 'Opus 5.5', efforts: ['low', 'medium', 'high'] },
      { modelId: 'claude-sonnet', title: 'Claude Sonnet', efforts: ['low', 'medium', 'high'] },
    ],
  },
  codexDescriptor,
];
const BRANCH = 'feature/nevo-1-persistence-rework';
const DIR = 'specs/active/persistence-rework';

function gitStateOf(git: GitCase): CheckoutGitState {
  const outside = (path: string, status: 'M' | 'A' = 'M') => ({
    path,
    status,
    kind: 'outside' as const,
  });
  const files =
    git === 'clean'
      ? []
      : [
          outside('package.json'),
          outside('scratch-notes.txt', 'A'),
          outside('packages/store/src/outbox.ts'),
          { path: `${DIR}/decisions.md`, status: 'M' as const, kind: 'saved' as const },
        ];

  return {
    git: 'on',
    branch: BRANCH,
    base: 'main',
    revision: `revision-${git}`,
    files,
    incomplete: false,
    attempts: [],
    waits: {
      runWithAgent: files.some((file) => file.kind !== 'saved'),
      close: files.length > 0,
      confirm: false,
    },
  };
}

/** The commit the Runtime refuses: a pre-commit hook rejected the line endings (dogfood). */
const commitRefused = new ApiError({
  kind: 'conflict',
  operation: 'git.commit',
  outcome: 'not-applied',
  retryable: false,
  status: 409,
  code: 'COMMIT_BLOCKED',
});

export function createMockServices({
  scenario,
  taskProjection,
  git = 'clean',
}: MockServicesOptions) {
  const defaults = createSpecFlowAppServices();
  const authoring = authoringApi('started');

  return createSpecFlowAppServices({
    authStore: createAuthStore(defaults.authApi, {
      authenticationRequired: false,
      authenticated: false,
      user: { id: 'story', name: 'Dominik' },
      loginMethods: { password: { enabled: false }, oidc: [] },
    }),
    runtimeInfoApi: { getInfo: () => Promise.resolve({ dataMode: 'project' }) },
    specsOverviewApi: createFixtureSpecsOverviewApi(),
    specificationApi: { getSpecificationWorkspace: () => workspaceOf(scenario) },
    taskApi: { getTask: never, getTaskList: never },
    taskAuthoringApi: {
      ...authoring,
      specificationActions: () => Promise.resolve(specProjectionOf(scenario)),
      ...(taskProjection ? { taskActions: () => Promise.resolve(taskProjection()) } : {}),
    },
    workflowExecutionApi: {
      start: never,
      finish: never,
      returnTo: never,
      reevaluateWait: never,
      abandon: never,
      // The role's settings name a model the provider does not offer: the dialog asks for one
      // (the ordinary manual launch, not a blocker).
      checkAgentExecution: () =>
        Promise.resolve({
          position: { step: 'implement' },
          agent: agentOptions['model-not-offered'],
        }),
      // The start is sent and its Session is being created: it never answers in the mock.
      startAgentExecution: never,
      closePreview: never,
      stopAgentExecution: never,
      retryAttemptCommit: never,
      confirmResult: never,
      takeOverAgentExecution: never,
      history: never,
      rejectResult: never,
      closeOccupancy: never,
      close: never,
    },
    managedSessionsApi: {
      ...defaults.managedSessionsApi,
      providers: () => Promise.resolve({ items: providers as never }),
    },
    documentApi: taskDocumentApi,
    agentNotesApi: createFixtureAgentNotesApi(notesOf(scenario)),
    checkoutGitApi: {
      state: () => Promise.resolve(gitStateOf(git)),
      commit: () => (git === 'commit-failed' ? Promise.reject(commitRefused) : never()),
    },
  });
}

/* ---------------------------------------------------------------------------------------------- */

const ContentContext = createContext<() => ReactNode>(() => null);

/** Lets the screen move the side navigation's current item (Task view → Tasks). */
export const NavContext = createContext<(key: NavKey) => void>(() => undefined);

function RouteContent() {
  const render = useContext(ContentContext);

  return <>{render()}</>;
}

interface NavTarget {
  href: string;
}

export type NavKey = 'overview' | 'sessions' | 'tasks' | 'documents' | 'notes';

function MockNavigation({ current, title }: { current: NavKey; title: string }) {
  const nodes = [
    {
      key: 'specification',
      label: title,
      children: [
        { key: 'overview', label: 'Overview', target: { href: '#overview' } },
        { key: 'sessions', label: 'Sessions', target: { href: '#sessions' } },
        { key: 'tasks', label: 'Tasks', target: { href: '#tasks' } },
        { key: 'documents', label: 'Documents', target: { href: '#documents' } },
        { key: 'notes', label: 'Notes', target: { href: '#notes' } },
      ],
    },
  ] as const satisfies readonly NavigationNode<NavTarget>[];
  const adapter: NavigationAdapter<NavTarget> = {
    match: (node) => (node.key === current ? 'active' : 'none'),
    renderLink: ({ children, className, isActive, node }) => (
      <a
        aria-current={isActive ? 'page' : undefined}
        className={className}
        href={node.target?.href}
      >
        {children}
      </a>
    ),
  };

  return (
    <div className="px-3 py-4">
      <SideNavigation
        adapter={adapter}
        label="Specification"
        nodes={nodes}
        rootIcons={{ specification: 'folder' }}
      />
    </div>
  );
}

export interface MockAppProps {
  readonly services: MockServicesOptions;
  readonly locale?: AppLocale;
  readonly nav?: NavKey;
  readonly children: () => ReactNode;
}

/** The routed frame: Query client, Router context with the faked ports, UI modules, the shell. */
export function MockApp({
  services,
  locale = 'en',
  nav: initialNav = 'overview',
  children,
}: MockAppProps) {
  const [nav, setNav] = useState<NavKey>(initialNav);
  const setup = useMemo(() => {
    const query = createSpecFlowQueryClient();
    query.setDefaultOptions({ queries: { retry: false }, mutations: { retry: false } });
    const appServices = createMockServices(services);
    const context: SpecFlowRouterContext = { services: appServices, auth: appServices.authStore };
    const root = createRootRouteWithContext<SpecFlowRouterContext>()({
      component: () => <Outlet />,
    });
    const page = createRoute({ getParentRoute: () => root, path: '$', component: RouteContent });
    const router = createRouter({
      routeTree: root.addChildren([page]),
      context,
      history: createMemoryHistory({ initialEntries: [`/specs/${SPEC_ID}`] }),
    });

    return { query, router };
    // A story's services are fixed for its lifetime.
  }, [services.scenario, services.git, services.taskProjection]);

  return (
    <QueryClientProvider client={setup.query}>
      <UiModulesProvider modules={builtInUiModuleRegistry}>
        <StoryLocalization locale={locale}>
          <NavContext.Provider value={setNav}>
            <ContentContext.Provider value={children}>
              <div className="h-dvh w-full">
                <AppShell
                  brandPrimary={defaultNevoBrand.coreColor}
                  style={{ height: '100%' }}
                  labels={{
                    navigationTitle: 'Specification navigation',
                    closeNavigation: 'Close navigation',
                  }}
                  navigation={
                    <MockNavigation
                      current={nav}
                      title={services.scenario === 'long-names' ? SPEC_TITLE : SPEC_TITLE}
                    />
                  }
                >
                  <RouterProvider router={setup.router as never} />
                </AppShell>
              </div>
            </ContentContext.Provider>
          </NavContext.Provider>
        </StoryLocalization>
      </UiModulesProvider>
    </QueryClientProvider>
  );
}
