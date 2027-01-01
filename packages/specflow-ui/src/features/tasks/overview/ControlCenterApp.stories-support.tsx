import { useMemo } from 'react';
import { QueryClientProvider } from '@tanstack/react-query';
import { RouterProvider, createMemoryHistory } from '@tanstack/react-router';
import type {
  SpecificationWorkspaceResponse,
  TaskListQuery,
  SpecificationTaskResponse,
  TaskListResponse,
} from '@nevo/specflow-contracts/specs/workspace';
import type { ArchetypeCatalogue } from '@nevo/specflow-contracts/documents';
import type {
  AgentStepExecutionCheck,
  FindingList,
  WorkflowActionProjection,
  WorkflowHistory,
} from '@nevo/specflow-contracts/workflow';
import type { WorkflowExecutionApi, WorkflowSubjectRef } from '../execution/api';
import { createFixtureSpecsOverviewApi } from '../../../../test-support/specs/overview/api';
import { createAuthStore } from '../../../auth/store';
import { createSpecFlowQueryClient } from '../../../app/queryClient';
import { createSpecFlowRouter } from '../../../app/router';
import { builtInUiModuleRegistry } from '../../../app/ui-modules/builtInUiModules';
import { UiModulesProvider } from '../../../app/ui-modules/UiModulesProvider';
import type { AppLocale } from '../../../i18n';
import { StoryLocalization } from '../../../i18n/StoryLocalization';
import { createSpecFlowAppServices } from '../../../services';
import type { DocumentApi } from '../../documents/api';
import type { AgentNotesApi } from '../../notes/read-model';
import { createFixtureAgentNotesApi } from '../../notes/page/noteEntries.stories-support';
import type { BranchUpdateApi } from '../../git/branch-update/api';
import type { CommitChangesApi } from '../../git/changes/api';
import type { BranchRemoteApi, ChangeRequestsApi, CheckoutGitApi } from '../../git/read-model';
import type { ManagedSessionsApi } from '../../sessions';
import type { SessionAssociationsApi } from '../../sessions/associations/api';
import { managedProviders } from '../../sessions/start/catalogue/providerDescriptors.stories-support';
import { SPEC } from '../execution/projections.stories-support';
import type { ProviderDescriptor, ProviderLimits } from '@nevo/specflow-contracts/sessions';
import { authoringApi, taskDocumentApi } from '../pages/ProjectTaskAuthoring.stories-support';
import {
  controlCenterHistory,
  controlCenterProjection,
  controlCenterTaskList,
  controlCenterWorkspace,
  type ControlCenterScenario,
} from './controlCenter.stories-support';
import type { AutomationApi } from '../execution/automation/api';

/*
 * The Specification control center of a project Runtime in the routed application (shell,
 * navigator, Overview and Tasks page routes); only the Runtime ports are fakes.
 */

export type ControlCenterPage = 'overview' | 'tasks' | 'tasks-blocking' | 'tasks-waiting';

/** What the faked Runtime answers: the workspace read, the projection and the Tasks page read. */
export interface ControlCenterSource {
  readonly workspace: () => Promise<SpecificationWorkspaceResponse>;
  readonly projection: () => WorkflowActionProjection | Promise<WorkflowActionProjection>;
  /** The Tasks list read; a throw is the read failing. */
  readonly taskList: (query: TaskListQuery) => TaskListResponse;
  /** The workflow history (the agent's attempt behind the last hand-off); absent: never answers. */
  readonly history?: () => WorkflowHistory;
  readonly documents?: DocumentApi;
  /** The document type catalogue (type titles and icons of the rows). */
  readonly catalogue?: ArchetypeCatalogue;
  /** Every finding of the Specification's run (its closed ones); absent: never answers. */
  readonly findings?: () => FindingList;
  /** The checkout's Git (the Repository block); absent: Git is off. */
  readonly git?: CheckoutGitApi;
  /** The pull requests of the branch; absent: their reads never answer. */
  readonly changeRequests?: ChangeRequestsApi;
  /** The person may see the Repository of the project; absent: that is never answered. */
  readonly offersRepository?: boolean;
  /** The branch against its remote and against the integration branch; absent: the reads fail. */
  readonly branchRemote?: BranchRemoteApi;
  readonly branchUpdate?: BranchUpdateApi;
  /** The files and diffs of the Branch page; absent: the reads fail. */
  readonly changes?: CommitChangesApi;
  /** The agent notes of the Specification (their list read and the owner's changes); absent: none. */
  readonly notes?: AgentNotesApi;
  /** Automation of the Specification; absent: its reads never answer, so nothing about it shows. */
  readonly automation?: AutomationApi;
  /** The Session list read (`GET /api/sessions`); absent: the Runtime's own (never answers here). */
  readonly sessions?: SessionAssociationsApi['list'];
  /** What the page of a Task reads; absent: it never answers. */
  readonly task?: () => SpecificationTaskResponse;
  /** A Task's projection (an Overview row's command reads it); absent: the authoring fixture's. */
  readonly taskActions?: (taskId: string) => WorkflowActionProjection;
  /**
   * Run with agent's check of a subject, with the providers its dialog offers; a start then stays in
   * flight ("Creating session…"). Absent: the dialog's check never answers.
   */
  readonly agentCheck?: (subject: WorkflowSubjectRef) => AgentStepExecutionCheck;
  /** Check outcome of a Task's agent; absent: the Runtime's own (never answers here). */
  readonly checkOutcome?: ManagedSessionsApi['reconcile'];
  /** What the Runtime answers a finish with; absent: it never answers. */
  readonly finish?: WorkflowExecutionApi['finish'];
  /** What the Runtime answers the Close dialog and a closing with; the rest never answers. */
  readonly closes?: Partial<WorkflowExecutionApi>;
  /** The provider limits reading (the agent picker's); absent: the default fake's. */
  readonly providerLimits?: () => Promise<ProviderLimits>;
  /** The provider catalogue; absent: every managed provider can start an agent. */
  readonly providers?: readonly ProviderDescriptor[];
}

const never = () => new Promise<never>(() => undefined);
const GIT_OFF: CheckoutGitApi = {
  state: () => Promise.resolve({ git: 'off' }),
  commit: () => Promise.reject(new Error('Git is off')),
};
const noAutomation: AutomationApi = {
  state: never,
  options: never,
  set: never,
};

function scenarioSource(scenario: ControlCenterScenario): ControlCenterSource {
  return {
    workspace: () => controlCenterWorkspace(scenario),
    projection: () => controlCenterProjection(scenario),
    taskList: (query) => controlCenterTaskList(scenario, query),
    history: () => controlCenterHistory(scenario),
  };
}

/** As the Runtime tells it: with Git on, an open Specification has a checkout. */
async function workspaceOf({ workspace, git }: ControlCenterSource) {
  const read = await workspace();

  return git && read.closedAt === undefined
    ? { checkout: { kind: 'linked' as const }, ...read }
    : read;
}

function services(source: ControlCenterSource) {
  const defaults = createSpecFlowAppServices();

  return createSpecFlowAppServices({
    authStore: createAuthStore(defaults.authApi, {
      authenticationRequired: false,
      authenticated: false,
      user: { id: 'story', name: 'Demo' },
      loginMethods: { password: { enabled: false }, oidc: [] },
    }),
    runtimeInfoApi: { getInfo: () => Promise.resolve({ dataMode: 'project' }) },
    specsOverviewApi: createFixtureSpecsOverviewApi(),
    specificationApi: { getSpecificationWorkspace: () => workspaceOf(source) },
    taskApi: {
      getTask: source.task ? () => Promise.resolve(source.task!()) : never,
      getTaskList: (_specId, query) => Promise.resolve().then(() => source.taskList(query)),
    },
    taskAuthoringApi: {
      ...authoringApi('started'),
      specificationActions: () => Promise.resolve(source.projection()),
      ...(source.taskActions
        ? {
            taskActions: (_specId: string, taskId: string) =>
              Promise.resolve(source.taskActions!(taskId)),
          }
        : {}),
    },
    workflowExecutionApi: {
      start: never,
      finish: source.finish ?? never,
      returnTo: never,
      reevaluateWait: never,
      abandon: never,
      checkAgentExecution: source.agentCheck
        ? (subject) => Promise.resolve(source.agentCheck!(subject))
        : never,
      startAgentExecution: never,
      closePreview: never,
      stopAgentExecution: never,
      taskChange: never,
      answerTaskChange: never,
      findings: source.findings ? () => Promise.resolve(source.findings!()) : never,
      decideFinding: never,
      answerFinding: never,
      retryAttemptCommit: never,
      confirmResult: never,
      takeOverAgentExecution: never,
      checkAgentInterrupt: never,
      interruptAgentExecution: never,
      checkHeldSuspensionSecure: never,
      listSecuredWork: () => Promise.resolve({ items: [] }),
      restoreSecuredWork: never,
      dropSecuredWork: never,
      history: source.history ? () => Promise.resolve(source.history!()) : never,
      rejectResult: never,
      withdrawAnswer: never,
      closeOccupancy: never,
      close: never,
      worktreeClosePreview: never,
      closeWorktree: never,
      pendingClose: never,
      closeOperation: never,
      resumeClose: never,
      cancelClose: never,
      ...source.closes,
    },
    documentApi: source.documents ?? taskDocumentApi,
    checkoutGitApi: source.git ?? GIT_OFF,
    ...(source.branchRemote ? { branchRemoteApi: source.branchRemote } : {}),
    ...(source.branchUpdate ? { branchUpdateApi: source.branchUpdate } : {}),
    ...(source.changes ? { commitChangesApi: source.changes } : {}),
    ...(source.changeRequests ? { changeRequestsApi: source.changeRequests } : {}),
    ...(source.offersRepository
      ? {
          projectRepositoryApi: {
            ...defaults.projectRepositoryApi,
            access: () => Promise.resolve({ view: true, 'view-worktree': true, fetch: true }),
          },
        }
      : {}),
    automationApi: source.automation ?? noAutomation,
    agentNotesApi: source.notes ?? createFixtureAgentNotesApi([]),
    ...(source.sessions
      ? {
          sessionAssociationsApi: { ...defaults.sessionAssociationsApi, list: source.sessions },
        }
      : {}),
    ...(source.agentCheck || source.providerLimits || source.checkOutcome
      ? {
          managedSessionsApi: {
            ...defaults.managedSessionsApi,
            providers: () =>
              Promise.resolve({ items: [...(source.providers ?? managedProviders)] }),
            ...(source.providerLimits ? { providerLimits: source.providerLimits } : {}),
            ...(source.checkOutcome ? { reconcile: source.checkOutcome } : {}),
          },
        }
      : {}),
    ...(source.catalogue
      ? {
          projectDocumentsApi: {
            ...defaults.projectDocumentsApi,
            catalogue: () => Promise.resolve(source.catalogue!),
          },
        }
      : {}),
  });
}

const paths: Record<ControlCenterPage, string> = {
  overview: `/specs/${SPEC}`,
  tasks: `/specs/${SPEC}/tasks`,
  'tasks-blocking': `/specs/${SPEC}/tasks?blocking=specification`,
  'tasks-waiting': `/specs/${SPEC}/tasks?group=waiting`,
};

/** The routed application on the Overview or the Tasks page of one scenario. */
export function ControlCenterApp({
  scenario,
  page = 'overview',
  path,
  locale,
  notes,
  sessions,
  history,
}: {
  readonly scenario: ControlCenterScenario;
  readonly page?: ControlCenterPage;
  /** An address of its own instead of the page's (the Notes page's routes). */
  readonly path?: string;
  readonly locale?: AppLocale;
  /** The agent notes the Runtime answers and changes; absent: none. */
  readonly notes?: AgentNotesApi;
  /** The Session list read; absent: never answers. */
  readonly sessions?: SessionAssociationsApi['list'];
  /** The workflow history read; absent: the scenario's. */
  readonly history?: () => WorkflowHistory;
}) {
  const source = useMemo(
    () => ({
      ...scenarioSource(scenario),
      ...(notes ? { notes } : {}),
      ...(sessions ? { sessions } : {}),
      ...(history ? { history } : {}),
    }),
    [scenario, notes, sessions, history],
  );

  return <RoutedSpecificationApp source={source} page={page} path={path} locale={locale} />;
}

/** The routed application on the Overview or the Tasks page, over a faked Runtime source. */
export function RoutedSpecificationApp({
  source,
  page = 'overview',
  path,
  locale = 'en',
}: {
  readonly source: ControlCenterSource;
  readonly page?: ControlCenterPage;
  readonly path?: string;
  readonly locale?: AppLocale;
}) {
  const setup = useMemo(() => {
    const query = createSpecFlowQueryClient();
    query.setDefaultOptions({ queries: { retry: false }, mutations: { retry: false } });
    const router = createSpecFlowRouter(
      createMemoryHistory({ initialEntries: [path ?? paths[page]] }),
      services(source),
    );

    return { query, router };
  }, [source, page, path]);

  return (
    <QueryClientProvider client={setup.query}>
      <UiModulesProvider modules={builtInUiModuleRegistry}>
        <StoryLocalization locale={locale}>
          <RouterProvider router={setup.router} />
        </StoryLocalization>
      </UiModulesProvider>
    </QueryClientProvider>
  );
}
