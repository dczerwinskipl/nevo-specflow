import type { FirstStepNotStarted } from '@nevo/specflow-contracts/workflow';
import { join } from 'node:path';
import compress from '@fastify/compress';
import type { AgentStepOrigin } from '@nevo/specflow-contracts/sessions';
import cookie from '@fastify/cookie';
import { RuntimeInfoResponseSchema } from '@nevo/specflow-contracts/runtime';
import type { TypeBoxTypeProvider } from '@fastify/type-provider-typebox';
import {
  openTaskChangeOf,
  engineAttemptCommits,
  openAgentAttempts,
  openWorkflow,
  readProjectDefinitions,
  withCheckoutQuiescence,
  type OpenWorkflowOptions,
} from '@nevo/specflow-engine';
import Fastify, {
  type FastifyInstance,
  type FastifyServerOptions,
  type RawServerBase,
} from 'fastify';

import {
  authCookieNames,
  createAuthFeature,
  type AuthFeatureDependencies,
  type RequestAuthorization,
} from '../features/auth';
import type { RuntimeEnvironment } from '../config/local-environment';
import type { RuntimeConfig } from '../config/types';
import {
  checkoutSessions,
  DEFAULT_MAX_CONCURRENT_AGENTS,
  DEFAULT_PHOTOS_KEY_ENV,
  createSessionsFeature,
  storeViewableSessions,
  type AgentStepOrigins,
  type SessionStepAttempts,
  type AgentTurnAdmission,
  type SessionsRuntime,
  projectSessionStoreDirectory,
  runtimeCheckoutQuiescence,
  type SessionReferenceOwner,
  type SessionDriver,
  type SessionEvents,
} from '../features/sessions';
import {
  createEngineRowAttempts,
  createEngineOverviewExecution,
  createEngineTaskSources,
  createProjectTaskEngine,
  createEngineWorkspaceTasks,
  createTasksFeature,
  type TasksFeatureDependencies,
} from '../features/tasks';
import {
  createDocumentsFeature,
  createEngineWorkspaceDocuments,
  type DocumentsFeatureDependencies,
} from '../features/documents';
import { createArtifacts, createArtifactsFeature } from '../features/artifacts';
import { createWorkstationPagePictures } from '../features/page-pictures';
import { createPhotos } from '../features/photos';
import {
  closingHost,
  createEngineChangeRequestSource,
  createGitFeature,
  createMergedChanges,
} from '../features/git';
import { createAgentNotesFeature, engineOperationCommit } from '../features/notes';
import {
  createWorkflowFeature,
  demoAgentAvailability,
  type WorkflowFeatureDependencies,
} from '../features/workflow';
import {
  agentStepOrigins,
  agentStepTitle,
  createAgentExecutionFeature,
  createUnavailableAgentStepExecutionFeature,
  shownSessionTitle,
} from '../features/agent-execution';
import {
  createDocsFeature,
  openProjectDocumentLookup,
  type DocsFeatureDependencies,
} from '../features/docs';
import { createAutomationFeature, type AutomationEvents } from '../features/automation';
import {
  createNotificationsFeature,
  type NotificationsFeatureOptions,
} from '../features/notifications';
import {
  createDecisionSessionsFeature,
  createUnavailableDecisionSessionsFeature,
} from '../features/decision-sessions';
import { createSettingsFeature, readProjectGit, type SettingsSource } from '../features/settings';
import { createWorkspaceOccupancy, createWorkspacesFeature } from '../features/workspaces';
import {
  createEngineAssociationTargets,
  createSessionAssociationsFeature,
  createSpecificationSessionInput,
  createStoreSessionAssociations,
  createWorkspaceSessionContribution,
  type AssociationTargets,
} from '../features/session-associations';
import {
  composeWorkspaceActivity,
  createSpecsFeature,
  releaseAfterQuiescence,
  type SpecsFeatureDependencies,
} from '../features/specs';
import {
  createDemoEnvironment,
  createDemoRuntime,
  registerDemoRoutes,
  type DemoEnvironment,
} from '../demo';
import {
  createOperationProgressRegistry,
  type OperationEventsStreamOptions,
  type OperationProgressRegistry,
} from '../features/operations';
import { createEventBus } from '../events';
import type { RuntimeFeature } from '../features/runtime-feature';
import { registerClientReads } from './client-reads';
import { registerRuntimeErrorHandler } from './error-handler';
import { registerEndpointPolicy } from './endpoint-policy';
import { registerOpenApi, registerOpenApiRoute } from './openapi';
import { registerSharedContracts } from './shared-contracts';
import { buildReferencedSchemaSerializer } from './serializer';
import { serializeRuntimeRequest, writeUnlessAbandoned } from './logging';
import { isRequestAtPublicOrigin } from './origin';
import { registerRuntimeWebApp, type RuntimeWebApp } from './web-app';
import { specFlowRoleCapabilities } from './roles';

export interface RuntimeAppDependencies {
  readonly demoEnvironment?: DemoEnvironment;
  readonly dataMode?: 'project' | 'demo';
  /** Enable the demo scenario seam (default off; demo data mode only, ignored otherwise). */
  readonly demoScenarios?: boolean;
  readonly tasks?: TasksFeatureDependencies;
  readonly documents?: DocumentsFeatureDependencies;
  /** Workflow action routes; the Engine of `specs` unless a backend is injected (tests). */
  readonly workflow?: Pick<WorkflowFeatureDependencies, 'port'>;
  /** Project documentation search; the Runtime start supplies the project root in project mode. */
  readonly docs?: DocsFeatureDependencies;
  /** The configuration files `GET /api/settings` shows; without them it answers 503. */
  readonly settings?: Pick<SettingsSource, 'loaded' | 'readDocuments' | 'projectRoot'> &
    Partial<Pick<SettingsSource, 'environment'>>;
  /** Where the keys of outside services are read from, by the name of their variable: `process.env` without it. */
  readonly environment?: RuntimeEnvironment;
  readonly sessions?: {
    references?: SessionReferenceOwner;
    storage?: { directory: string; projectId: string; workspace?: string };
    driver?: SessionDriver | readonly SessionDriver[];
    /** Engine facts of associated Specifications and Tasks (default: the Engine, project mode). */
    targets?: AssociationTargets;
    /** Agent step origins of Sessions (default: the Engine's attempt records, project mode). */
    agentStepOrigins?: AgentStepOrigins;
    /** The agent step attempts of a Session (default: the agent-execution feature, project mode). */
    stepAttempts?: SessionStepAttempts;
    /** Agent attempt Turns of Sessions (default: the agent-execution feature, project mode). */
    agentTurns?: AgentTurnAdmission;
  };
  readonly auth?: AuthFeatureDependencies;
  readonly specs?: SpecsFeatureDependencies;
  readonly notifications?: Partial<
    Pick<NotificationsFeatureOptions, 'store' | 'transport' | 'now' | 'reconciliationIntervalMs'>
  >;
  readonly webApp?: RuntimeWebApp;
  /** Generic long-running operation progress (SSE). Injectable for tests. */
  readonly operations?: {
    readonly registry?: OperationProgressRegistry;
    readonly heartbeatMs?: number;
    readonly waitMs?: number;
    readonly maxStreams?: number;
    readonly maxStreamsPerPrincipal?: number;
    readonly maxWaiting?: number;
    /** Injectable clock and idle threshold of the operation status derivation (tests). */
    readonly now?: () => Date;
    readonly staleAfterMs?: number;
  };
}

export const RUNTIME_FASTIFY_OPTIONS = {
  // Above the longest schema-legal path parameter (a 200 character id), so the schema answers 404 or
  // 400 instead of the router answering 414 FST_ERR_MAX_PARAM_LENGTH (Fastify's default is 100).
  routerOptions: {
    maxParamLength: 256,
  },
  logger: {
    level: 'warn',
    stream: process.stderr,
    serializers: {
      req: serializeRuntimeRequest,
    },
    hooks: { logMethod: writeUnlessAbandoned },
  },
  ajv: {
    customOptions: {
      coerceTypes: false,
      removeAdditional: false,
    },
  },
  // Each response serializer resolves only the shared contracts it references.
  schemaController: { compilersFactory: { buildSerializer: buildReferencedSchemaSerializer } },
} satisfies FastifyServerOptions;

export async function createRuntimeApp(
  config: RuntimeConfig,
  dependencies: RuntimeAppDependencies = {},
): Promise<FastifyInstance> {
  const app = Fastify(RUNTIME_FASTIFY_OPTIONS);
  await configureRuntimeApp(app, config, dependencies);

  return app;
}

export async function configureRuntimeApp<RawServer extends RawServerBase>(
  app: FastifyInstance<RawServer>,
  config: RuntimeConfig,
  dependencies: RuntimeAppDependencies = {},
): Promise<void> {
  await app.register(cookie);
  // Only the built UI is compressed. API, including SSE, keeps its existing behavior.
  await app.register(compress, { global: false, encodings: ['br', 'gzip'] });
  registerRuntimeErrorHandler(app);
  registerClientReads(app);
  await registerEndpointPolicy(app, config.server.rateLimit);
  // Before any route: OpenAPI generation captures only routes registered after it.
  await registerOpenApi(app, {
    // Trusted local mode needs no credential; required authentication reads the session cookie.
    sessionCookie:
      config.authentication.mode === 'required'
        ? authCookieNames(config.server.port).session
        : undefined,
  });
  registerSharedContracts(app);

  const mode = dependencies.dataMode ?? 'project';
  const demo =
    mode === 'demo'
      ? createDemoRuntime(
          dependencies.demoEnvironment ??
            createDemoEnvironment({
              showcase: true,
              scenarios: dependencies.demoScenarios === true,
            }),
        )
      : undefined;
  // The demo workflow is built and seeded before anything is served: a demo that cannot be seeded
  // does not start (never a Runtime that answers 404s for its own catalogue).
  await demo?.start();
  const progressRegistry = dependencies.operations?.registry ?? createOperationProgressRegistry();
  const progressStream: OperationEventsStreamOptions = {
    ...(dependencies.operations?.heartbeatMs !== undefined
      ? { heartbeatMs: dependencies.operations.heartbeatMs }
      : {}),
    ...(dependencies.operations?.waitMs !== undefined
      ? { waitMs: dependencies.operations.waitMs }
      : {}),
    ...(dependencies.operations?.maxStreams !== undefined
      ? { maxStreams: dependencies.operations.maxStreams }
      : {}),
    ...(dependencies.operations?.maxStreamsPerPrincipal !== undefined
      ? { maxStreamsPerPrincipal: dependencies.operations.maxStreamsPerPrincipal }
      : {}),
    ...(dependencies.operations?.maxWaiting !== undefined
      ? { maxWaiting: dependencies.operations.maxWaiting }
      : {}),
  };
  const engine = dependencies.specs?.engine;
  const environment = dependencies.environment ?? process.env;
  const docsFeature = createDocsFeature({
    ...(config.docs ? { configuration: config.docs } : {}),
    // Demo data serves no project documentation.
    ...(demo ? {} : { dependencies: { env: environment, ...dependencies.docs } }),
    // `docs.view` is checked at the Engine's project; without an Engine the docs routes answer 503.
    projectId: () => engine?.context.project.projectId,
    ...(engine && !demo ? { engine } : {}),
  });
  // Project mode: the Engine's workflow operations, opened per request with the definitions and
  // the documentation of each Specification's checkout (for `project-document` context
  // references) as they are now.
  const projectDocument = openProjectDocumentLookup(docsFeature.activeDocumentFiles);
  // Who carries a decision out depends on what only the Runtime knows; bound once that is composed.
  const decisionsHolder: {
    automation?: NonNullable<OpenWorkflowOptions['decisionAutomation']>;
  } = {};
  const decisionAutomation = async (specId: string) =>
    decisionsHolder.automation?.(specId) ?? { state: 'off' as const, tries: new Map() };
  // Demo mode: the same operations over the demo's in-memory workflow state.
  const taskEngine =
    demo?.taskEngine ??
    (engine
      ? createProjectTaskEngine(engine, () =>
          openWorkflow(engine, { projectDocument: projectDocument(), decisionAutomation }),
        )
      : undefined);
  // Which checkouts agent Session Turns work in: Close never removes one of them (and holds a
  // checkout against new Turns while it removes it).
  const workspaceOccupancy = createWorkspaceOccupancy();
  // Project mode: a write Turn of a Specification's Session gets an invocation capability and
  // writes through the local agent broker (D11).
  // Agent step execution: the Session coordinator is read at request time (the Sessions feature owns it).
  const sessionsHolder: { runtime?: SessionsRuntime } = {};
  const sessionOwnersHolder: { owner?: SessionReferenceOwner } = {};
  const agentExecution =
    mode === 'project' && engine
      ? createAgentExecutionFeature({
          engine,
          projectDocument,
          decisionAutomation,
          coordinator: () => sessionsHolder.runtime?.coordinator,
          artifacts: () => artifacts,
          sessionOwners: () => sessionOwnersHolder.owner,
          projectId: () => engine.context.project.projectId,
          maxConcurrentAgents:
            config.sessions?.maxConcurrentAgents ?? DEFAULT_MAX_CONCURRENT_AGENTS,
          ...(config.sessions?.agentInstructions !== undefined
            ? { agentInstructions: config.sessions.agentInstructions }
            : {}),
          ...(config.sessions?.webEnabled !== undefined
            ? { webEnabled: config.sessions.webEnabled }
            : {}),
          progress: { registry: progressRegistry, stream: progressStream },
        })
      : undefined;
  // What happened, said by the feature that owns it to whoever reacts; each owner types its events.
  const events = createEventBus<SessionEvents & AutomationEvents>({
    onFailure: ({ type, handler, error }) =>
      app.log.warn({ err: error, event: type, handler }, 'An event handler failed'),
  });
  // Close hooks run in reverse, so this one runs after those of the features.
  app.addHook('onClose', (_instance, done) => {
    events.close();
    done();
  });
  const decisionSessions =
    engine && taskEngine && agentExecution
      ? createDecisionSessionsFeature({
          engine,
          openWorkflow: taskEngine.openWorkflow,
          sessions: () => sessionsHolder.runtime?.coordinator,
          agents: agentExecution.agentStepExecution,
          archetypeOfStep: agentExecution.archetypeOfSession,
          automationOf: (specId) => automation.read(specId),
          projectId: () => engine.context.project.projectId,
          log: app.log,
        })
      : undefined;
  if (decisionSessions) {
    decisionsHolder.automation = decisionSessions.decisionAutomation;
  }

  // Automation of a Specification starts agents through agent step execution (#381).
  const automation = createAutomationFeature(
    engine && taskEngine && agentExecution && decisionSessions
      ? {
          engine,
          decisions: decisionSessions.decisions,
          openWorkflow: taskEngine.openWorkflow,
          agentStepExecution: agentExecution.agentStepExecution,
          events,
          providersReady: async () => {
            await agentExecution.firstStepStarter.ready?.();
          },
          recheckProviders: async () => sessionsHolder.runtime?.coordinator?.providers(),
          authorizePrincipal: (principal) => principals.authorize?.(principal),
          projectId: () => engine.context.project.projectId,
          ownsSessions: () => sessionsHolder.runtime?.coordinator !== undefined,
        }
      : undefined,
  );
  const sessionStorage =
    dependencies.sessions?.storage ??
    (mode === 'project' && config.sessions?.enabled && engine
      ? {
          directory: projectSessionStoreDirectory(engine),
          projectId: engine.context.project.projectId,
          workspace: engine.context.workspace.root,
        }
      : undefined);
  const pictures = sessionStorage
    ? createWorkstationPagePictures({
        owner: sessionStorage.directory,
        ...(config.sessions?.browserExecutable !== undefined
          ? { executable: config.sessions.browserExecutable }
          : {}),
      })
    : undefined;
  if (pictures) {
    app.addHook('onReady', () => pictures.sweep());
    app.addHook('onClose', () => pictures.close());
  }

  const photosKey = config.sessions?.photosKeyEnv ?? DEFAULT_PHOTOS_KEY_ENV;
  const artifacts =
    sessionStorage && pictures
      ? createArtifacts({
          sessionStore: () => sessionsHolder.runtime?.coordinator?.store,
          directory: join(sessionStorage.directory, 'artifacts'),
          pictures,
          photos: createPhotos({
            key: () => ({ name: photosKey, value: environment[photosKey] }),
            pictures,
          }),
        })
      : undefined;
  const sessionsFeature = createSessionsFeature({
    ...(engine ? { engine } : {}),
    events,
    ...(dependencies.sessions?.agentStepOrigins
      ? { agentStepOrigins: dependencies.sessions.agentStepOrigins }
      : mode === 'project' && taskEngine
        ? {
            agentStepOrigins: (specId: string) => agentStepOrigins(taskEngine.openWorkflow, specId),
          }
        : {}),
    workspaceOccupancy,
    ...(agentExecution
      ? {
          invocationCapabilities: agentExecution.capabilities,
          settleAgentAttempt: agentExecution.settleAgentAttempt,
          applySavedAnswers: agentExecution.applySavedAnswers,
          agentTurns: agentExecution.agentTurns,
          stepAttempts: agentExecution.stepAttempts,
        }
      : {}),
    ...(decisionSessions
      ? { turnSettled: decisionSessions.turnSettled, webAccess: decisionSessions.webAccess }
      : {}),
    ...(dependencies.sessions?.stepAttempts
      ? { stepAttempts: dependencies.sessions.stepAttempts }
      : {}),
    ...(dependencies.sessions?.agentTurns ? { agentTurns: dependencies.sessions.agentTurns } : {}),
    config: mode === 'project' ? config.sessions : undefined,
    storage: sessionStorage,
    ...(artifacts ? { artifacts } : {}),
    driver: dependencies.sessions?.driver,
    ...(demo
      ? {
          demoList: {
            source: demo.sessionList,
            projectId: demo.environment.state.catalogue.project.id,
          },
          demoReads: demo.managedSessionReads,
        }
      : {}),
  });
  sessionsHolder.runtime = sessionsFeature.runtime;
  // The association registry: the demo catalogue, or the Session store behind the Engine facts.
  const associationTargets =
    demo?.associationTargets ??
    dependencies.sessions?.targets ??
    createEngineAssociationTargets(
      engine,
      dependencies.tasks?.definitions ??
        (taskEngine ? createEngineTaskSources(taskEngine).definitions : undefined),
    );
  const associations =
    demo?.sessionReferences ??
    createStoreSessionAssociations(sessionsFeature.runtime, associationTargets);
  const sessionReferences: SessionReferenceOwner =
    (demo ? undefined : dependencies.sessions?.references) ?? associations;
  sessionOwnersHolder.owner = sessionReferences;
  // Demo mode serves the real document read routes from the demo directories, and the real Task
  // document routes from the demo Tasks.
  const documentReadSource = dependencies.documents?.readSource ?? demo?.documentReadSource;
  const taskDocuments = dependencies.documents?.taskDocuments ?? demo?.taskDocuments;
  // The Runtime's single project: every `spec.*` check runs at `specScope(projectId, specId)`.
  const projectId = () =>
    demo
      ? demo.environment.state.catalogue.project.id
      : (engine?.context.project.projectId ?? dependencies.sessions?.storage?.projectId);
  // Project mode: the Engine is the source of the workspace `tasks` (the Task resources and runs)
  // and `documents` sections, the Session association registry of the `sessions`
  // section, and both feed the partial `activity` history, unless a contribution was injected (tests).
  const specContributions = dependencies.specs?.contributions ?? demo?.contributions;
  // Agent step execution Sessions are named by their step and attempt, in the workspace and the list.
  const agentSteps = taskEngine
    ? {
        agentSteps: {
          origins: (specId: string) => agentStepOrigins(taskEngine.openWorkflow, specId),
          title: (stored: string | undefined, origin: AgentStepOrigin) =>
            shownSessionTitle(stored, agentStepTitle(origin)),
        },
        ...(agentExecution ? { taskChangeWaits: agentExecution.taskChangeWaits } : {}),
      }
    : {};
  // The Specifications feature keeps Create's first-step results; bound once it is composed below.
  const firstStepRefusals: {
    of?: (specId: string, authz?: RequestAuthorization) => Promise<FirstStepNotStarted | undefined>;
  } = {};
  const contributions = demo
    ? specContributions
    : {
        ...specContributions,
        ...(taskEngine && !specContributions?.tasks
          ? {
              // The Tasks' active works read each open agent attempt's Turn from agent execution;
              // the recent results read their attempt commits from the attempt journals.
              tasks: createEngineWorkspaceTasks(
                taskEngine,
                agentExecution?.agentStepExecution.turnActivity,
                engine ? engineAttemptCommits(engine) : undefined,
              ),
            }
          : {}),
        ...(engine && !specContributions?.documents
          ? { documents: createEngineWorkspaceDocuments(engine) }
          : {}),
        ...(!specContributions?.activity
          ? {
              activity: async (
                specId: string,
                input: Parameters<typeof composeWorkspaceActivity>[0],
              ) => {
                // A refused agent start of the first step Create asked for is part of the history.
                const refused = await firstStepRefusals.of?.(specId).catch(() => undefined);

                return composeWorkspaceActivity({
                  ...input,
                  ...(refused?.at !== undefined
                    ? {
                        firstStepNotStarted: {
                          stepTitle: refused.step.title || refused.step.id,
                          detail: refused.detail ?? refused.code,
                          at: refused.at,
                          // The agent reason, so the client says why in its own words.
                          ...(refused.agent?.kind === 'unavailable'
                            ? {
                                agentReason: refused.agent.reason,
                                ...(refused.agent.cause ? { agentCause: refused.agent.cause } : {}),
                              }
                            : {}),
                        },
                      }
                    : {}),
                });
              },
            }
          : {}),
        ...(!specContributions?.sessions
          ? {
              sessions: createWorkspaceSessionContribution({
                sessions: sessionsFeature.runtime,
                projectId,
                ...agentSteps,
              }),
            }
          : {}),
      };
  // Create's "then run the first step with this agent" is started by agent step execution.
  const firstStepStarter = dependencies.specs?.firstStepStarter ?? agentExecution?.firstStepStarter;
  // Bound once the auth feature exists (it is composed after the product features it authorizes).
  const principals: {
    authorize?: (principal: string) => RequestAuthorization | undefined;
  } = {};
  // One reader of the Git host: its answers and its rate limit are shared by every feature.
  const changeRequests =
    demo?.git.changeRequests ??
    (engine ? createEngineChangeRequestSource(engine, environment) : undefined);
  const mergedChanges = changeRequests && createMergedChanges(changeRequests);
  const closeThrough =
    dependencies.specs?.closingHost ??
    (changeRequests ? () => closingHost(changeRequests) : undefined);
  const specsFeature = createSpecsFeature({
    ...(config.specs ? { config: config.specs } : {}),
    dependencies: {
      authorizePrincipal: (principal) => principals.authorize?.(principal),
      // Close asks whether an agent can work in a checkout it removes: this Runtime's own Turns
      // while it owns the Session store, else the store's owner record.
      engine:
        engine &&
        withCheckoutQuiescence(
          engine,
          runtimeCheckoutQuiescence({
            engine,
            sessions: sessionsFeature.runtime,
            runningSessions: (workspaceId) => workspaceOccupancy.runningSessions(workspaceId),
          }),
        ),
      ...(closeThrough ? { closingHost: closeThrough } : {}),
      // Beside the Runtime that has the project (its Session store) this one only answers.
      ownsProject: () =>
        config.sessions?.enabled !== true || sessionsFeature.runtime?.coordinator !== undefined,
      overviewRepository: dependencies.specs?.overviewRepository ?? demo?.overviewRepository,
      workspaceRepository: dependencies.specs?.workspaceRepository ?? demo?.workspaceRepository,
      contributions,
      ...(taskEngine
        ? { overviewExecution: createEngineOverviewExecution(taskEngine, app.log) }
        : {}),
      // A list row's Requires attention is its Overview's: the Sessions that wait for the owner's
      // input and the Tasks' interrupted agent attempts too.
      ...(demo
        ? {}
        : {
            overviewRowAttention: {
              sessionInput: createSpecificationSessionInput({
                sessions: sessionsFeature.runtime,
                ...agentSteps,
              }),
              ...(taskEngine
                ? {
                    attempts: createEngineRowAttempts(
                      taskEngine,
                      agentExecution?.agentStepExecution.turnActivity,
                    ),
                  }
                : {}),
            },
          }),
      sessions: sessionReferences,
      projectId,
      ...(demo ? { branchReads: demo.branchReads } : {}),
      ...(mergedChanges
        ? {
            mergedChanges: mergedChanges.read,
            lastMergedChanges: mergedChanges.last,
            openChangeRequest: mergedChanges.stillOpen,
          }
        : {}),
      // Branch update's Resolve with agent runs a Turn in a Session of the Specification (#264).
      ...(mode === 'project' && engine
        ? { branchUpdateSessions: () => sessionsFeature.runtime?.coordinator }
        : {}),
      // Create's first-step intent: the Runtime starts the first step with an agent after Create.
      ...(firstStepStarter ? { firstStepStarter } : {}),
      // Close deletes a checkout only after the documentation index there is released (E9).
      releaseWorkspace: releaseAfterQuiescence(
        workspaceOccupancy,
        docsFeature.releaseWorkspaceDocs,
      ),
      ...(engine
        ? {
            runningSessions: checkoutSessions({
              engine,
              sessions: sessionsFeature.runtime,
              runningSessions: (workspaceId) => workspaceOccupancy.runningSessions(workspaceId),
            }),
            viewableSessions: storeViewableSessions(sessionsFeature.runtime),
          }
        : {}),
      // The demo Runtime serves its own Create routes (and events route) below.
      ...(demo
        ? {}
        : {
            progress: {
              registry: progressRegistry,
              stream: progressStream,
              ...(dependencies.operations?.now ? { now: dependencies.operations.now } : {}),
              ...(dependencies.operations?.staleAfterMs !== undefined
                ? { staleAfterMs: dependencies.operations.staleAfterMs }
                : {}),
            },
          }),
    },
  });
  firstStepRefusals.of = (specId, authz) => specsFeature.firstStepNotStarted(specId, authz);
  const productFeatures: readonly RuntimeFeature[] = [
    // First: it hears the successful changes of every route registered after it.
    automation,
    specsFeature,
    createTasksFeature({
      ...(taskEngine ? { engine: taskEngine } : {}),
      ...dependencies.tasks,
      sessions: dependencies.tasks?.sessions ?? sessionReferences,
      projectId,
    }),
    createDocumentsFeature({
      ...(documentReadSource ? { readSource: documentReadSource } : {}),
      ...(engine ? { engine } : {}),
      projectId,
      // The demo emulates the writes under `/api/demo/...`; the real write routes are project-only.
      ...(demo ? { writeRoutes: false } : {}),
      operations: {
        registry: progressRegistry,
        ...(dependencies.operations?.now ? { now: dependencies.operations.now } : {}),
      },
      ...(dependencies.documents?.writeSource
        ? { writeSource: dependencies.documents.writeSource }
        : {}),
      ...(taskDocuments ? { taskDocuments } : {}),
    }),
    // The owner's Git state and commit of a checkout; the demo answers what it can from memory.
    createGitFeature({
      ...(demo
        ? {
            source: demo.git.checkout,
            remote: demo.git.remote,
            project: demo.git.project,
            branch: demo.git.branch,
          }
        : engine
          ? {
              engine,
              ...(agentExecution ? { checkoutAgent: agentExecution.checkoutAgent } : {}),
            }
          : {}),
      ...(changeRequests ? { changeRequests } : {}),
      projectId,
      environment,
    }),
    createWorkflowFeature({
      ...(taskEngine ? { openWorkflow: taskEngine.openWorkflow } : {}),
      // What only the Runtime knows of the agent option; the demo runs no agent.
      ...(agentExecution
        ? {
            agentAvailability: agentExecution.agentAvailability,
            agentReturn: agentExecution.agentStepExecution.returnStep,
          }
        : demo
          ? { agentAvailability: demoAgentAvailability }
          : {}),
      // Now says why the agent Create was asked to start did not start (project Runtime only).
      ...(demo
        ? {}
        : {
            firstStepNotStarted: (specId: string, authz) => firstStepRefusals.of!(specId, authz),
          }),
      // Retry commit acts on the Project Home's agent attempts; the demo Runtime has none.
      // An operation may start as the owner confirms or retries: the commit then waits like any other.
      ...(engine && !demo
        ? {
            openAgentAttempts: () =>
              openAgentAttempts(
                engine,
                agentExecution ? { commitWaits: agentExecution.commitWaits } : {},
              ),
          }
        : {}),
      ...dependencies.workflow,
      projectId,
    }),
    // The agent notes of a Specification (ADR 0031) and the owner's changes of their lifecycle
    // (ADR 0032), over the same workflow operations; the demo Runtime records no commit.
    createAgentNotesFeature({
      ...(taskEngine ? { openWorkflow: taskEngine.openWorkflow } : {}),
      ...(engine && !demo ? { operationCommit: engineOperationCommit(engine) } : {}),
      projectId,
    }),
    sessionsFeature,
    // The demo has no artifacts: its Sessions list none.
    createArtifactsFeature({
      ...(artifacts && !demo ? { artifacts } : {}),
      identity: (sessionId) => associations.identity(sessionId),
    }),
    // Without an Engine the agent step execution routes answer 503, like the workflow routes; the
    // demo runs no agent, so its list of their secured work is empty.
    agentExecution ?? createUnavailableAgentStepExecutionFeature({ demo: demo !== undefined }),
    decisionSessions ?? createUnavailableDecisionSessionsFeature(),
    createSessionAssociationsFeature({
      associations,
      targets: associationTargets,
      projectId,
      // Demo mode reads associations from the catalogue; it has no composed create.
      ...(demo ? {} : { sessions: sessionsFeature.runtime }),
    }),
    createSettingsFeature({
      ...(dependencies.settings
        ? {
            source: {
              environment,
              ...dependencies.settings,
              roles: specFlowRoleCapabilities(),
              // The demo has no Project Home: no Git, and the definitions the product ships.
              ...(demo
                ? { definitions: demo.definitions }
                : engine
                  ? {
                      git: () => readProjectGit(engine.context),
                      definitions: () => readProjectDefinitions(engine),
                    }
                  : {}),
            },
          }
        : {}),
    }),
    createWorkspacesFeature({
      ...(engine ? { engine } : {}),
      // Demo data lists the demo workspace registry over the same route.
      ...(demo ? { source: demo.workspaceList } : {}),
      projectId,
    }),
    docsFeature,
    createNotificationsFeature(
      mode === 'project' && engine && !demo
        ? {
            stateRoot: engine.context.project.stateRoot,
            events,
            authz: {
              authMode: config.authentication.mode,
              ...(config.authentication.localUserId
                ? { localUserId: config.authentication.localUserId }
                : {}),
              projectId,
              authorizePrincipal: (principal) => principals.authorize?.(principal),
            },
            ownsNotifications: () => sessionsHolder.runtime?.coordinator !== undefined,
            getSessionContext: async (sessionId, turnId) => {
              const ctx = await sessionsHolder.runtime?.coordinator?.notificationContext(
                sessionId,
                turnId,
              );
              if (!ctx) {
                return undefined;
              }

              const identity = await associations.identity(sessionId).catch(() => undefined);

              return {
                ...ctx,
                ...(identity?.specId ? { specId: identity.specId } : {}),
              };
            },
            listPendingInteractions: async () =>
              (await sessionsHolder.runtime?.coordinator?.pendingNotificationInteractions()) ?? [],
            ...(agentExecution
              ? {
                  readAttemptState: (attemptId: string) =>
                    agentExecution.notificationAttemptState(attemptId),
                }
              : {}),
            ...(engine
              ? {
                  listOpenTaskChanges: async () => {
                    const attempts = await openAgentAttempts(engine);
                    const listing = await attempts.journal.listActive();
                    const open = [];
                    for (const journal of listing.journals) {
                      const taskChange = openTaskChangeOf(journal);
                      if (taskChange) {
                        open.push({
                          specId: journal.subject.specId,
                          attemptId: journal.operationId,
                          proposalId: taskChange.proposalId,
                          ...(journal.actor.details.sessionId
                            ? { sessionId: journal.actor.details.sessionId }
                            : {}),
                          ...(journal.turns.at(-1)?.turnId
                            ? { turnId: journal.turns.at(-1)!.turnId }
                            : {}),
                        });
                      }
                    }

                    return open;
                  },
                }
              : {}),
            readAutomation: (specId) => automation.readStanding(specId),
            listAutomationStandings: () => automation.listStandings(),
            readDisplayNames: async ({ specId, taskId }) => {
              if (!specId) {
                return {};
              }

              const [specFact, taskFacts] = await Promise.all([
                associationTargets.specification(specId).catch(() => undefined),
                taskId
                  ? associationTargets.tasks(specId, [taskId]).catch(() => [])
                  : Promise.resolve([]),
              ]);
              const specTitle = specFact?.state === 'available' ? specFact.value.title : undefined;
              const taskFact = taskFacts[0];
              const taskTitle = taskFact?.state === 'available' ? taskFact.value.title : undefined;

              return {
                ...(specTitle ? { specTitle } : {}),
                ...(taskTitle ? { taskTitle } : {}),
              };
            },
            ...(dependencies.notifications ?? {}),
          }
        : undefined,
    ),
  ];

  const authFeature = createAuthFeature({
    authentication: config.authentication,
    ...(config.authorization ? { authorization: config.authorization } : {}),
    authorizationResources: productFeatures.flatMap((feature) => feature.authorizationResources),
    roles: specFlowRoleCapabilities(),
    ...(config.server.publicOrigin ? { publicOrigin: config.server.publicOrigin } : {}),
    serverPort: config.server.port,
    secureCookies: config.server.tls.enabled,
    ...(dependencies.auth ? { dependencies: dependencies.auth } : {}),
  });

  principals.authorize = (principal) => authFeature.authorizePrincipal(principal);
  await authFeature.register(app);

  app.withTypeProvider<TypeBoxTypeProvider>().get(
    '/api/runtime/info',
    {
      config: { openApiPublic: true },
      schema: {
        tags: ['Runtime'],
        summary: 'Read the Runtime data mode',
        response: { 200: RuntimeInfoResponseSchema },
      },
    },
    (_request, reply) => {
      reply.header('Cache-Control', 'no-store');

      return {
        dataMode: mode,
      };
    },
  );
  registerOpenApiRoute(app);

  for (const feature of productFeatures) {
    await feature.register?.(app);
  }

  if (demo) {
    registerDemoRoutes(app, demo, { registry: progressRegistry, stream: progressStream });
  }

  if (dependencies.webApp) {
    registerRuntimeWebApp(app, dependencies.webApp);

    return;
  }

  app.get('/', (request, reply) => {
    if (
      config.server.publicOrigin &&
      !isRequestAtPublicOrigin(config.server.publicOrigin, request.host, config.server.tls.enabled)
    ) {
      return reply.redirect(config.server.publicOrigin);
    }

    return {
      service: 'Nevo SpecFlow Runtime API',
      status: 'ok',
      message: 'This address serves the Runtime API, not the SpecFlow web UI.',
    };
  });
}
