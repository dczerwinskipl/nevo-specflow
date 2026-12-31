import {
  branchUpdateReadOperation,
  createRuntimeBranchUpdateApi,
  type BranchUpdateApi,
} from '../features/git/branch-update/api';
import { createRuntimeOperationsApi, type OperationsApi } from '../shared/operations/operationsApi';
import { createManagedSessionsApi, type ManagedSessionsApi } from '../features/sessions';
import type { DemoCreationApi } from '../features/specs/creation/api/api.demo';
import { createDemoCreationApi } from '../features/specs/creation/api/api.demo';
import {
  createProjectCreationApi,
  type ProjectCreationApi,
} from '../features/specs/creation/api/api.project';
import { createSpecErrorCodes } from '../features/specs/creation/errors/createSpecErrors';
import { createApiTransport } from '../api';
import {
  createRuntimeAutomationApi,
  type AutomationApi,
} from '../features/tasks/execution/automation/api';
import type { SessionsApi } from '../features/sessions/api';
import {
  createSessionAssociationsApi,
  type SessionAssociationsApi,
} from '../features/sessions/associations/api';
import { createDemoSessionsApi } from '../features/sessions/api.demo';
import { createHttpClient, type HttpClient } from '@nevo/http-client';

import { createBrowserAuthApi, type AuthApi } from '../auth/api';
import { createRuntimeInfoApi, type RuntimeInfoApi } from './runtimeInfoApi';
import { createAuthStore, type AuthStore } from '../auth/store';
import { createAuthRecoveryCoordinator, type AuthRecoveryCoordinator } from '../auth/recovery';
import { createProtectedRuntimeHttpClient } from './createProtectedRuntimeHttpClient';
import {
  createRuntimeSpecsOverviewApi,
  type SpecsOverviewApi,
} from '../features/specs/overview/data/api';
import {
  createRuntimeSpecificationApi,
  type SpecificationApi,
} from '../features/specs/read-model/api';
import { createRuntimeTaskApi, type TaskApi } from '../features/tasks/api';
import {
  createRuntimeTaskAuthoringApi,
  workflowErrorCodes,
  type TaskAuthoringApi,
} from '../features/tasks/authoring/api';
import {
  closeErrorCodes,
  createRuntimeWorkflowExecutionApi,
  type WorkflowExecutionApi,
} from '../features/tasks/execution/api';
import {
  createRuntimeWorkspaceApi,
  workspacesReadOperation,
  type WorkspaceApi,
} from '../features/workspaces/read-model';
import {
  createRuntimeDocsApi,
  docsErrorCodes,
  docsReadOperation,
  type DocsApi,
} from '../features/docs/read-model';
import {
  createRuntimeDocumentApi,
  type DocumentApi,
  type DocumentsApi,
} from '../features/documents/api';
import { createDemoDocumentsApi } from '../features/documents/api.demo';
import {
  branchRemoteReadOperation,
  changeRequestsReadOperation,
  createRuntimeChangeRequestsApi,
  type ChangeRequestsApi,
  checkoutGitReadOperation,
  createRuntimeBranchRemoteApi,
  createRuntimeCheckoutGitApi,
  createRuntimeProjectRepositoryApi,
  projectRepositoryReadOperation,
  type BranchRemoteApi,
  type CheckoutGitApi,
  type ProjectRepositoryApi,
} from '../features/git/read-model';
import {
  commitChangesReadOperation,
  createRuntimeCommitChangesApi,
  type CommitChangesApi,
} from '../features/git/changes/api';
import { createProjectDocumentsApi } from '../features/documents/api.project';
import {
  agentNotesReadOperation,
  createRuntimeAgentNotesApi,
  type AgentNotesApi,
} from '../features/notes/read-model';
import {
  createRuntimeSettingsApi,
  settingsReadOperation,
  type SettingsApi,
} from '../features/settings/read-model';

export interface SpecFlowAppServices {
  readonly managedSessionsApi: ManagedSessionsApi;
  /** Session associations of a project Runtime: association read, Session list, composed create. */
  readonly sessionAssociationsApi: SessionAssociationsApi;
  readonly runtimeInfoApi: RuntimeInfoApi;
  readonly authApi: AuthApi;
  readonly authStore: AuthStore;
  readonly authRecovery: AuthRecoveryCoordinator;
  readonly specsOverviewApi: SpecsOverviewApi;
  readonly specificationApi: SpecificationApi;
  readonly taskApi: TaskApi;
  /** Task authoring of a project Runtime: projections, Task commands, Task documents. */
  readonly taskAuthoringApi: TaskAuthoringApi;
  /** Manual workflow execution of a project Runtime: start, finish, return, abandon, Close. */
  readonly workflowExecutionApi: WorkflowExecutionApi;
  /** The registered workspaces of the project (`GET /api/workspaces`, project and demo Runtime alike). */
  readonly workspaceApi: WorkspaceApi;
  /** The documentation of one registered workspace (`/api/workspaces/:workspaceId/docs…`). */
  readonly docsApi: DocsApi;
  readonly documentApi: DocumentApi;
  /** Document tree, catalogue and writes of the demo Runtime (writes emulated under `/api/demo`). */
  readonly demoDocumentsApi: DocumentsApi;
  /**
   * The same port in a project Runtime: the real tree, catalogue and write routes. The documents
   * feature picks one of the two by Runtime mode (`useDocumentsApi`).
   */
  readonly projectDocumentsApi: DocumentsApi;
  readonly sessionsApi: SessionsApi;
  readonly demoCreationApi: DemoCreationApi;
  /** Specification creation of a project Runtime (the demo Runtime uses `demoCreationApi`). */
  readonly projectCreationApi: ProjectCreationApi;
  /** Lists of long-running operations and their live progress (generic, best effort). */
  readonly operationsApi: OperationsApi;
  /** The Git state of a Specification's checkout and the owner's commit of chosen files. */
  readonly checkoutGitApi: CheckoutGitApi;
  /** The update of a Specification branch from its integration branch, and its commit history. */
  readonly branchUpdateApi: BranchUpdateApi;
  /** The project's Git remote: fetch, and a Specification branch's push and pull. */
  readonly branchRemoteApi: BranchRemoteApi;
  /** The pull requests of a Specification's branch and their checks (ADR 0046). */
  readonly changeRequestsApi: ChangeRequestsApi;
  /** The Repository of the whole project: all branches, and what the Git host knows of them. */
  readonly projectRepositoryApi: ProjectRepositoryApi;
  /** The changes of an agent attempt commit: its manifest and its files' patches (read only). */
  readonly commitChangesApi: CommitChangesApi;
  /** The agent notes of a Specification (read only, ADR 0031). */
  readonly agentNotesApi: AgentNotesApi;
  /** Automation of a Specification: its state, what it could do and its changes. */
  readonly automationApi: AutomationApi;
  /** How this SpecFlow is set up (read only) and whether the user may see it. */
  readonly settingsApi: SettingsApi;
}

export interface SpecFlowServicesOptions {
  readonly managedSessionsApi?: ManagedSessionsApi;
  readonly sessionAssociationsApi?: SessionAssociationsApi;
  readonly http?: HttpClient;
  readonly runtimeInfoApi?: RuntimeInfoApi;
  readonly authApi?: AuthApi;
  readonly authStore?: AuthStore;
  readonly authRecovery?: AuthRecoveryCoordinator;
  readonly specsOverviewApi?: SpecsOverviewApi;
  readonly specificationApi?: SpecificationApi;
  readonly taskApi?: TaskApi;
  readonly taskAuthoringApi?: TaskAuthoringApi;
  readonly workflowExecutionApi?: WorkflowExecutionApi;
  readonly workspaceApi?: WorkspaceApi;
  readonly docsApi?: DocsApi;
  readonly documentApi?: DocumentApi;
  readonly demoDocumentsApi?: DocumentsApi;
  readonly projectDocumentsApi?: DocumentsApi;
  readonly sessionsApi?: SessionsApi;
  readonly demoCreationApi?: DemoCreationApi;
  readonly projectCreationApi?: ProjectCreationApi;
  readonly operationsApi?: OperationsApi;
  readonly checkoutGitApi?: CheckoutGitApi;
  readonly branchUpdateApi?: BranchUpdateApi;
  readonly branchRemoteApi?: BranchRemoteApi;
  readonly changeRequestsApi?: ChangeRequestsApi;
  readonly projectRepositoryApi?: ProjectRepositoryApi;
  readonly commitChangesApi?: CommitChangesApi;
  readonly agentNotesApi?: AgentNotesApi;
  readonly automationApi?: AutomationApi;
  readonly settingsApi?: SettingsApi;
}

export function createSpecFlowAppServices(
  optionsOrClient: SpecFlowServicesOptions | HttpClient = {},
): SpecFlowAppServices {
  const options: SpecFlowServicesOptions =
    'get' in optionsOrClient && 'post' in optionsOrClient
      ? { http: optionsOrClient }
      : optionsOrClient;

  const http = options.http ?? createHttpClient();
  const authApi = options.authApi ?? createBrowserAuthApi(http);
  const authStore = options.authStore ?? createAuthStore(authApi);
  const authRecovery = options.authRecovery ?? createAuthRecoveryCoordinator(authStore);
  const runtimeHttp = createProtectedRuntimeHttpClient(http, authRecovery);

  // Specification reads: failures are classified once (ApiError), cancellation passes through.
  const specsRead = createApiTransport(runtimeHttp, { operation: 'specs.read' });
  const specsOverviewApi = options.specsOverviewApi ?? createRuntimeSpecsOverviewApi(specsRead);

  const specificationApi = options.specificationApi ?? createRuntimeSpecificationApi(specsRead);

  return {
    managedSessionsApi: options.managedSessionsApi ?? createManagedSessionsApi(runtimeHttp),
    sessionAssociationsApi:
      options.sessionAssociationsApi ?? createSessionAssociationsApi(runtimeHttp),
    runtimeInfoApi: options.runtimeInfoApi ?? createRuntimeInfoApi(runtimeHttp),
    authApi,
    authStore,
    authRecovery,
    specsOverviewApi,
    specificationApi,
    taskApi: options.taskApi ?? createRuntimeTaskApi(runtimeHttp),
    taskAuthoringApi:
      options.taskAuthoringApi ??
      createRuntimeTaskAuthoringApi(
        createApiTransport(runtimeHttp, { operation: 'tasks', codes: workflowErrorCodes }),
      ),
    workflowExecutionApi:
      options.workflowExecutionApi ??
      createRuntimeWorkflowExecutionApi(
        createApiTransport(runtimeHttp, {
          operation: 'workflow',
          codes: { ...workflowErrorCodes, ...closeErrorCodes },
        }),
      ),
    workspaceApi:
      options.workspaceApi ??
      createRuntimeWorkspaceApi(
        createApiTransport(runtimeHttp, { operation: workspacesReadOperation }),
      ),
    docsApi:
      options.docsApi ??
      createRuntimeDocsApi(
        createApiTransport(runtimeHttp, { operation: docsReadOperation, codes: docsErrorCodes }),
      ),
    documentApi: options.documentApi ?? createRuntimeDocumentApi(runtimeHttp),
    demoDocumentsApi: options.demoDocumentsApi ?? createDemoDocumentsApi(runtimeHttp),
    projectDocumentsApi:
      options.projectDocumentsApi ??
      createProjectDocumentsApi(
        createApiTransport(runtimeHttp, { operation: 'documents.read' }),
        runtimeHttp,
      ),
    sessionsApi: options.sessionsApi ?? createDemoSessionsApi(runtimeHttp),
    demoCreationApi: options.demoCreationApi ?? createDemoCreationApi(runtimeHttp),
    projectCreationApi:
      options.projectCreationApi ??
      createProjectCreationApi(
        createApiTransport(runtimeHttp, { operation: 'specs.create', codes: createSpecErrorCodes }),
      ),
    operationsApi: options.operationsApi ?? createRuntimeOperationsApi(runtimeHttp),
    checkoutGitApi:
      options.checkoutGitApi ??
      createRuntimeCheckoutGitApi(
        createApiTransport(runtimeHttp, { operation: checkoutGitReadOperation }),
      ),
    branchUpdateApi:
      options.branchUpdateApi ??
      createRuntimeBranchUpdateApi(
        createApiTransport(runtimeHttp, { operation: branchUpdateReadOperation }),
      ),
    branchRemoteApi:
      options.branchRemoteApi ??
      createRuntimeBranchRemoteApi(
        createApiTransport(runtimeHttp, { operation: branchRemoteReadOperation }),
      ),
    changeRequestsApi:
      options.changeRequestsApi ??
      createRuntimeChangeRequestsApi(
        createApiTransport(runtimeHttp, { operation: changeRequestsReadOperation }),
      ),
    projectRepositoryApi:
      options.projectRepositoryApi ??
      createRuntimeProjectRepositoryApi(
        createApiTransport(runtimeHttp, { operation: projectRepositoryReadOperation }),
      ),
    commitChangesApi:
      options.commitChangesApi ??
      createRuntimeCommitChangesApi(
        createApiTransport(runtimeHttp, { operation: commitChangesReadOperation }),
      ),
    automationApi:
      options.automationApi ??
      createRuntimeAutomationApi(
        createApiTransport(runtimeHttp, { operation: 'automation', codes: workflowErrorCodes }),
      ),
    agentNotesApi:
      options.agentNotesApi ??
      createRuntimeAgentNotesApi(
        createApiTransport(runtimeHttp, { operation: agentNotesReadOperation }),
      ),
    settingsApi:
      options.settingsApi ??
      createRuntimeSettingsApi(
        createApiTransport(runtimeHttp, { operation: settingsReadOperation }),
      ),
  };
}

export const defaultSpecFlowServices: SpecFlowAppServices = createSpecFlowAppServices();
