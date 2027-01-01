import type { FastifyInstance, FastifyRequest, RawServerBase } from 'fastify';
import { Type } from 'typebox';
import {
  isWritingSessionMode,
  SessionCapabilities,
  CreateSessionSchema,
  StartTurnSchema,
  CancelTurnSchema,
  RespondInteractionSchema,
  SessionIdSchema,
  TurnIdSchema,
  WorkIdSchema,
  ContentIdSchema,
  InteractionIdSchema,
  SessionSnapshotSchema,
  HistoryPageSchema,
  WorkPageSchema,
  ActionPageSchema,
  ContentPageSchema,
  ProviderCatalogueSchema,
  ProviderCatalogueQuerySchema,
  CreateSessionResultSchema,
  StartTurnResultSchema,
  CancelTurnResultSchema,
  RespondInteractionResultSchema,
  ReconcileTurnResultSchema,
  type CreateSession,
  type StartTurn,
  type RespondInteraction,
  type ProviderDescriptor,
  type SessionMode,
} from '@nevo/specflow-contracts/sessions';
import type { SessionCoordinator } from '../lifecycle/coordinator';
import type { AgentTurnAdmission } from '../effects/engine';
import type { StoreCommand } from '../persistence/protocol';
import { SessionError } from '../errors';
import { effective, readableBy } from './projection';
import {
  authorizeSession,
  authorizeSessionWrite,
  authorizedIdentity,
  sessionIdentity,
} from './authorization';
import {
  authorizeProviderCatalogue,
  authorizedProviderModes,
  canViewProviderLimits,
  withoutHoldReasons,
} from './catalogue-authorization';
import { createSessionStreams } from './stream';
import {
  registerProviderLimitCheckRoutes,
  registerProviderLimitsRoute,
  registerTelemetryRoutes,
} from './telemetry';
import { registerSessionManagementRoutes } from './management';
import {
  agentStepReader,
  withAgentAttempt,
  stepAttemptsReader,
  type AgentStepOrigins,
  type SessionStepAttempts,
} from './agent-step';
import { registerSessionErrorHandling } from './error-handling';
import {
  capabilityRefusal,
  sessionEventReplayParameters,
  sessionEventStream,
  sessionReadDocs,
  sessionRouteErrors,
} from './route-docs';
import { registerSessionListRoute, storeSessionListSource, type SessionListSource } from './list';
import {
  registerDemoManagedSessionReads,
  type DemoManagedSessionReads,
} from '../demo/managed-reads';
import { registerSessionWorkspaceFileRoutes } from './workspace-files';
import type { SpecFlowEngine } from '@nevo/specflow-engine';

const closed = { additionalProperties: false } as const;
const params = (extra: Record<string, typeof SessionIdSchema> = {}) =>
  Type.Object({ sessionId: SessionIdSchema, ...extra }, closed);
const pageQuery = Type.Object(
  {
    before: Type.Optional(Type.String({ maxLength: 2048 })),
    limit: Type.Optional(Type.String({ pattern: '^[1-9][0-9]?$' })),
  },
  closed,
);
interface Params {
  sessionId: string;
  turnId?: string;
  workId?: string;
  contentId?: string;
  interactionId?: string;
}
interface Query {
  before?: string;
  limit?: string;
  revision?: string;
  offset?: string;
  limitBytes?: string;
  after?: string;
}
const query = (request: FastifyRequest) => request.query as Query;
const ids = (request: FastifyRequest) => request.params as Params;
const count = (value: string | undefined, fallback: number, max: number) => {
  const n = value === undefined ? fallback : Number(value);
  if (!Number.isSafeInteger(n) || n < 1 || n > max) {
    throw new SessionError('SESSION_INPUT_INVALID', 'Page limit is out of range.');
  }

  return n;
};

/** The mode whose write capability a Start request must authorize, including queued owner messages. */
export function modeForStartAuthorization(
  requested: SessionMode | undefined,
  active: SessionMode | undefined,
  saved: SessionMode,
): SessionMode {
  return requested ?? active ?? saved;
}

export function registerSessionRoutes<RawServer extends RawServerBase>(
  app: FastifyInstance<RawServer>,
  options: {
    coordinator?: SessionCoordinator;
    projectId?: string;
    /**
     * Catalogue entries of the providers the configuration withholds (not allowed by the project,
     * or turned off on this workstation), listed after the drivers' own entries.
     */
    withheldProviders?: readonly ProviderDescriptor[];
    /** Demo mode: the catalogue's Session list, served without managed Sessions. */
    demoList?: { source: SessionListSource; projectId: string };
    /** Demo mode: the read-only reads of the managed Session screen (no coordinator). */
    demoReads?: DemoManagedSessionReads;
    /** The step and attempt of agent step execution Sessions (`agentStep` of every Session read). */
    agentStepOrigins?: AgentStepOrigins;
    /** The agent step attempts of a Session, with their finishing Turns (`stepAttempts`). */
    stepAttempts?: SessionStepAttempts;
    /** The Session's open agent attempt (`AgentTurnAdmission.attemptMessaging`). */
    attemptMessaging?: AgentTurnAdmission['attemptMessaging'];
    /** An owner message to the Session's open agent attempt (`AgentTurnAdmission.ownerMessage`). */
    ownerMessage?: AgentTurnAdmission['ownerMessage'];
    /** Engine for resolving Session workspaces (worktrees and primary checkout). */
    engine?: SpecFlowEngine;
    /** Fallback workspace root when managed Sessions run without an Engine. */
    fallbackWorkspace?: string;
  },
): void {
  const agentStepOf = agentStepReader(options.agentStepOrigins);
  const stepAttemptsOf = stepAttemptsReader(options.stepAttempts);
  const streams = createSessionStreams(app);
  const demoReads = options.coordinator ? undefined : options.demoReads;
  app.register((feature, _options, registered) => {
    registerSessionErrorHandling(feature);
    const coordinator = () => {
      if (!options.coordinator) {
        throw new SessionError('SESSION_DISABLED', 'Managed Sessions are disabled.');
      }

      return options.coordinator;
    };

    const authorize = (request: FastifyRequest, manage = false) =>
      authorizeSession(request, coordinator(), ids(request).sessionId, manage);
    async function authorizeExecution(request: FastifyRequest, continuation = false) {
      const identity = await authorize(request, true);
      const response = request.body as RespondInteraction;
      if (continuation && response.kind === 'permission' && response.decision === 'deny') {
        return identity;
      }

      const snapshot = await coordinator().snapshot(
        ids(request).sessionId,
        request.authz.readContext().subject,
      );
      const mode = continuation
        ? (snapshot.activeTurn?.mode ?? snapshot.session.mode)
        : modeForStartAuthorization(
            (request.body as StartTurn).mode,
            snapshot.activeTurn?.mode,
            snapshot.session.mode,
          );
      if (isWritingSessionMode(mode)) {
        // Store-derived identity; execute-write never takes the home Specification's scope.
        authorizeSessionWrite(request, identity);
      }

      return identity;
    }

    function authorizeCreate(
      request: FastifyRequest,
      _reply: unknown,
      done: (error?: Error) => void,
    ) {
      request.authz.requireAccess();
      coordinator();
      request.authz.require({
        resource: SessionCapabilities,
        capability: SessionCapabilities.capabilities.Create,
        scope: { projectId: options.projectId! },
      });
      const createMode = (request.body as CreateSession | undefined)?.mode;
      if (createMode && isWritingSessionMode(createMode)) {
        authorizeSessionWrite(request, { projectId: options.projectId! });
      }

      done();
    }

    const actor = (request: FastifyRequest) => request.authz.readContext().subject;
    registerTelemetryRoutes(feature, coordinator, { snapshot: !demoReads });
    /** One stored page of the request's Session, as the caller may see it. */
    const readable = async (
      request: FastifyRequest,
      read: Extract<StoreCommand, { op: 'history' | 'work' | 'actions' }>,
    ) =>
      readableBy(
        await coordinator().store.call(read),
        request,
        authorizedIdentity(request, read.sessionId),
      );
    /** The coordinator-backed reads of the Session screen; demo mode serves its own instead. */
    function registerManagedReads() {
      feature.get(
        '/api/session-providers',
        {
          config: { openApiResponses: sessionRouteErrors.providers },
          schema: {
            ...sessionReadDocs.providers,
            querystring: ProviderCatalogueQuerySchema,
            response: { 200: ProviderCatalogueSchema, ...capabilityRefusal },
          },
        },
        async (request) => {
          request.authz.requireAccess();
          const sessions = coordinator();
          const writeScope = await authorizeProviderCatalogue(
            request,
            options.projectId!,
            (sessionId) => sessionIdentity(sessions, sessionId),
          );
          const permissions = request.authz.resolveCapabilities({
            resource: SessionCapabilities,
            scope: writeScope,
          });

          const providers = await sessions.providers(
            (request.query as { specId?: string }).specId,
            { recheck: (request.query as { recheck?: 'true' }).recheck === 'true' },
          );

          return {
            items: [
              ...authorizedProviderModes(
                canViewProviderLimits(request, options.projectId!)
                  ? providers
                  : withoutHoldReasons(providers),
                permissions['execute-write'],
              ),
              ...(options.withheldProviders ?? []),
            ],
          };
        },
      );
      registerProviderLimitsRoute(
        feature,
        () => options.projectId!,
        (viewer) => coordinator().telemetry.providerLimits({ viewer }),
        (sessionId) => sessionIdentity(coordinator(), sessionId),
      );
      registerProviderLimitCheckRoutes(
        feature,
        () => options.projectId!,
        coordinator,
        (sessionId) => sessionIdentity(coordinator(), sessionId),
      );
      feature.get(
        '/api/sessions/:sessionId',
        {
          preHandler: (request) => authorize(request),
          config: { openApiResponses: sessionRouteErrors.snapshot },
          schema: {
            ...sessionReadDocs.snapshot,
            params: params(),
            response: { 200: SessionSnapshotSchema, ...capabilityRefusal },
          },
        },
        async (request) => {
          const identity = authorizedIdentity(request, ids(request).sessionId);
          const snapshot = effective(
            await coordinator().snapshot(ids(request).sessionId, actor(request)),
            request,
            coordinator().provider,
            identity,
          );
          const agentStep = await agentStepOf(request, identity);
          if (agentStep) {
            snapshot.session.agentStep = agentStep;
            const stepAttempts = await stepAttemptsOf(request, identity);
            if (stepAttempts) {
              snapshot.session.stepAttempts = stepAttempts;
            }
          }

          // The Composer writes to the open attempt, said before the owner writes.
          const attempt =
            identity.specId !== undefined && options.attemptMessaging
              ? await options
                  .attemptMessaging(identity.specId, identity.sessionId)
                  .catch(() => undefined)
              : undefined;
          withAgentAttempt(snapshot, attempt, request, identity);

          return readableBy(snapshot, request, identity);
        },
      );
      feature.get(
        '/api/sessions/:sessionId/history',
        {
          preHandler: (request) => authorize(request),
          config: { openApiResponses: sessionRouteErrors.history },
          schema: {
            ...sessionReadDocs.history,
            params: params(),
            querystring: pageQuery,
            response: { 200: HistoryPageSchema, ...capabilityRefusal },
          },
        },
        async (request) => {
          const q = query(request);
          if (!q.before) {
            throw new SessionError(
              'SESSION_CURSOR_INVALID',
              'History requires a cursor from the Session snapshot.',
            );
          }

          return readable(request, {
            op: 'history',
            sessionId: ids(request).sessionId,
            actor: actor(request),
            before: q.before,
            limit: count(q.limit, 40, 40),
          });
        },
      );
      feature.get(
        '/api/sessions/:sessionId/turns/:turnId/work',
        {
          preHandler: (request) => authorize(request),
          config: { openApiResponses: sessionRouteErrors.page },
          schema: {
            ...sessionReadDocs.work,
            params: params({ turnId: TurnIdSchema }),
            querystring: pageQuery,
            response: { 200: WorkPageSchema, ...capabilityRefusal },
          },
        },
        (request) =>
          readable(request, {
            op: 'work',
            sessionId: ids(request).sessionId,
            turnId: ids(request).turnId!,
            actor: actor(request),
            before: query(request).before,
            limit: count(query(request).limit, 40, 40),
          }),
      );
      feature.get(
        '/api/sessions/:sessionId/work/:workId/actions',
        {
          preHandler: (request) => authorize(request),
          config: { openApiResponses: sessionRouteErrors.page },
          schema: {
            ...sessionReadDocs.actions,
            params: params({ workId: WorkIdSchema }),
            querystring: pageQuery,
            response: { 200: ActionPageSchema, ...capabilityRefusal },
          },
        },
        (request) =>
          readable(request, {
            op: 'actions',
            sessionId: ids(request).sessionId,
            workId: ids(request).workId!,
            actor: actor(request),
            before: query(request).before,
            limit: count(query(request).limit, 40, 40),
          }),
      );
      feature.get(
        '/api/sessions/:sessionId/content/:contentId',
        {
          preHandler: (request) => authorize(request),
          config: { openApiResponses: sessionRouteErrors.content },
          schema: {
            ...sessionReadDocs.content,
            params: params({ contentId: ContentIdSchema }),
            querystring: Type.Object(
              {
                revision: Type.String({ pattern: '^[0-9]+$', maxLength: 16 }),
                offset: Type.Optional(Type.String({ pattern: '^[0-9]+$', maxLength: 16 })),
                limitBytes: Type.Optional(Type.String({ pattern: '^[0-9]+$', maxLength: 6 })),
              },
              closed,
            ),
            response: { 200: ContentPageSchema, ...capabilityRefusal },
          },
        },
        (request) =>
          coordinator().store.call({
            op: 'content',
            sessionId: ids(request).sessionId,
            contentId: ids(request).contentId!,
            revision: query(request).revision!,
            offset: Number(query(request).offset ?? 0),
            limitBytes: count(query(request).limitBytes, 65536, 65536),
          }),
      );
      feature.get(
        '/api/sessions/:sessionId/events',
        {
          preHandler: (request) => authorize(request),
          config: {
            openApiResponses: { ...sessionEventStream, ...sessionRouteErrors.events },
            openApiParameters: sessionEventReplayParameters,
          },
          schema: {
            ...sessionReadDocs.events,
            response: { ...capabilityRefusal },
            params: params(),
            querystring: Type.Object(
              { after: Type.Optional(Type.String({ pattern: '^[0-9]+$', maxLength: 16 })) },
              closed,
            ),
          },
        },
        async (request, reply) => {
          return streams.open(
            request,
            reply,
            coordinator(),
            ids(request).sessionId,
            actor(request),
            query(request).after,
            agentStepOf,
            options.attemptMessaging,
          );
        },
      );
    }

    if (demoReads) {
      registerDemoManagedSessionReads(feature, demoReads, streams);
    } else {
      registerManagedReads();
    }

    registerSessionManagementRoutes(feature, coordinator, agentStepOf);
    registerSessionListRoute(
      feature,
      () =>
        options.coordinator || !options.demoList
          ? storeSessionListSource(coordinator())
          : options.demoList.source,
      () => (options.coordinator ? options.projectId! : (options.demoList?.projectId ?? '')),
      options.coordinator ? options.agentStepOrigins : undefined,
    );

    feature.post(
      '/api/sessions',
      {
        bodyLimit: 256 * 1024,
        preHandler: authorizeCreate,
        config: { openApiResponses: sessionRouteErrors.create },
        schema: {
          tags: ['Sessions'],
          summary: 'Create a standalone Session',
          description:
            'Create a standalone managed Session under session.create at trusted project scope. A requestId deduplicates identical create attempts; changed body under the same actor/command/scope key is IDEMPOTENCY_CONFLICT. Allocation does not launch the provider. The provider is selected from current configuration and validated on admission; mock mode performs no native execution. This route never creates a Specification association.',
          body: CreateSessionSchema,
          response: { 201: CreateSessionResultSchema, ...capabilityRefusal },
        },
      },
      async (request, reply) => {
        return reply
          .code(201)
          .send(await coordinator().create(actor(request), request.body as CreateSession));
      },
    );

    feature.post(
      '/api/sessions/:sessionId/turns',
      {
        bodyLimit: 256 * 1024,
        preHandler: async (request) => {
          await authorizeExecution(request);
        },
        config: { openApiResponses: sessionRouteErrors.start },
        schema: {
          tags: ['Sessions'],
          summary: 'Start a Turn',
          description:
            "Start a Turn with a prompt and optional model/mode/effort overrides, without changing the Session's saved defaults. For an owner message to an open workflow attempt, mode/providerModeId capture the selected mode for any queued continuation; they do not change the running Turn. Requires session.manage at store-derived scope, plus project-wide session.execute-write for writing modes (workspace-write and unrestricted). Runtime validates selected provider, compatible native mode and verified associated workspace before dispatch; a Turn does not fall back to the Runtime checkout. Accepted 202 is durable admission, not a promise the provider succeeded; resolve uncertain outcome by idempotent retry/reads.",
          params: params(),
          body: StartTurnSchema,
          response: { 202: StartTurnResultSchema, ...capabilityRefusal },
        },
      },
      async (request, reply) => {
        const body = request.body as StartTurn;
        const { sessionId } = ids(request);
        const identity = authorizedIdentity(request, sessionId);
        // Prevented at the boundary: in the Session of an open agent attempt the message belongs
        // to that attempt (its scope, permissions and journal), never to a separate chat Turn.
        if (identity.specId !== undefined && options.ownerMessage) {
          if (body.agentAttempt && (body.modelId ?? body.effort)) {
            throw new SessionError(
              'SESSION_INPUT_INVALID',
              "A message to the agent's attempt keeps its agent and model; its selected Session mode is captured with the message if it must wait for a later Turn.",
            );
          }

          const routed = await options.ownerMessage(identity.specId, {
            sessionId,
            principal: actor(request),
            requestId: body.requestId,
            message: body.message,
            ...(body.mode !== undefined ? { mode: body.mode } : {}),
            ...(body.providerModeId !== undefined ? { providerModeId: body.providerModeId } : {}),
            ...(body.agentAttempt ? { expectedAttempt: body.agentAttempt.attemptId } : {}),
          });
          if (routed) {
            return reply.code(202).send(routed);
          }
        } else if (body.agentAttempt || (await agentStepOf(request, identity))) {
          // Fails closed: a message for an attempt, or in a Session an agent attempt worked in,
          // where this Runtime cannot route it to the attempt (no home Specification, or agent
          // execution is off) never starts a separate chat Turn. Every attempt Session has a home
          // Specification: agent step execution refuses a Turn in any other.
          throw new SessionError(
            'TURN_CONFLICT',
            "This message cannot reach the agent's attempt in this Runtime; nothing was sent.",
            { reason: 'agent-attempt-closed' },
          );
        }

        const { agentAttempt: _none, ...input } = body;

        return reply.code(202).send(await coordinator().start(actor(request), sessionId, input));
      },
    );
    feature.post(
      '/api/sessions/:sessionId/turns/:turnId/cancel',
      {
        bodyLimit: 65536,
        preHandler: (request) => authorize(request, true),
        config: { openApiResponses: sessionRouteErrors.cancel },
        schema: {
          tags: ['Sessions'],
          summary: 'Cancel a Turn',
          description:
            'Cancel exactly the requested active Turn under session.manage. A replay with the same requestId cannot cancel a later Turn, and a terminal Turn may answer an idempotent no-op. Acknowledge the request, not proof that a native process immediately stopped.',
          params: params({ turnId: TurnIdSchema }),
          body: CancelTurnSchema,
          response: { 202: CancelTurnResultSchema, ...capabilityRefusal },
        },
      },
      async (request, reply) =>
        reply
          .code(202)
          .send(
            await coordinator().cancel(
              actor(request),
              ids(request).sessionId,
              ids(request).turnId!,
              (request.body as { requestId: string }).requestId,
            ),
          ),
    );
    feature.post(
      '/api/sessions/:sessionId/turns/:turnId/reconcile',
      {
        bodyLimit: 65536,
        preHandler: (request) => authorize(request, true),
        config: { openApiResponses: sessionRouteErrors.reconcile },
        schema: {
          tags: ['Sessions'],
          summary: 'Reconcile the outcome of a Turn',
          description:
            'Reconcile a Turn from positive Engine settlement or native-stop evidence only. Requires session.manage; no caller-supplied outcome, force flag or prompt replay. A live process remains SESSION_RECOVERY_REQUIRED; an absent recorded process can settle interrupted with PROCESS_STOPPED. Startup recovery follows the same evidence rules.',
          params: params({ turnId: TurnIdSchema }),
          body: CancelTurnSchema,
          response: { 200: ReconcileTurnResultSchema, ...capabilityRefusal },
        },
      },
      async (request, reply) =>
        reply
          .code(200)
          .send(
            await coordinator().reconcile(
              actor(request),
              ids(request).sessionId,
              ids(request).turnId!,
              (request.body as { requestId: string }).requestId,
            ),
          ),
    );
    feature.post(
      '/api/sessions/:sessionId/interactions/:interactionId/respond',
      {
        // Four 16 KiB answers plus IDs, envelope and JSON escaping.
        bodyLimit: 512 * 1024,
        preHandler: (request) => authorizeExecution(request, true),
        config: { openApiResponses: sessionRouteErrors.respond },
        schema: {
          tags: ['Sessions'],
          summary: 'Respond to an interaction of a Turn',
          description:
            'Respond to the current canonical answerable interaction under session.manage, with requestId replay. All answers must match the immutable question sequence (answer followed by additionalAnswers), option IDs and text policy, and permission approval is for the exact command once, never blanket authorization. A stale/expired interaction conflicts; denying a permission does not automatically fail the Turn.',
          params: params({ interactionId: InteractionIdSchema }),
          body: RespondInteractionSchema,
          response: { 202: RespondInteractionResultSchema, ...capabilityRefusal },
        },
      },
      async (request, reply) =>
        reply
          .code(202)
          .send(
            await coordinator().respond(
              actor(request),
              ids(request).sessionId,
              ids(request).interactionId!,
              request.body as RespondInteraction,
            ),
          ),
    );

    if (options.coordinator) {
      registerSessionWorkspaceFileRoutes(feature, {
        coordinator: options.coordinator,
        ...(options.engine ? { engine: options.engine } : {}),
        ...(options.fallbackWorkspace ? { fallbackWorkspace: options.fallbackWorkspace } : {}),
      });
    }

    registered();
  });
}
