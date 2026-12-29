import { createHash, createHmac, randomBytes } from 'node:crypto';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { Type } from 'typebox';
import {
  ProviderLimitCheckSchema,
  ProviderLimitsQuerySchema,
  ProviderLimitsSchema,
  SessionCapabilities,
  SessionIdSchema,
  TelemetrySnapshotSchema,
  RefreshTelemetrySchema,
  RefreshTelemetryReceiptSchema,
  WithdrawProviderLimitPermissionSchema,
  validateTelemetrySnapshot,
  type ProviderLimits,
  type RefreshTelemetry,
  type TelemetrySnapshot,
  type WithdrawProviderLimitPermission,
} from '@nevo/specflow-contracts/sessions';
import type { SessionCoordinator } from '../lifecycle/coordinator';
import { TelemetryRateLimited } from '../lifecycle/telemetry';
import { SessionError } from '../errors';
import { authorizeSession, authorizedIdentity } from './authorization';
import { capabilityRefusal, sessionReadDocs, sessionRouteErrors } from './route-docs';
import type { SessionIdentity } from '../persistence/protocol';
import { resolveSessionPermissions, sessionScope } from '../scope';
import {
  authorizeProviderCatalogue,
  canViewProviderLimits,
  requireProviderLimits,
} from './catalogue-authorization';

const accessKey = randomBytes(32);

/** An opaque cache/access generation, never a capability or an authorization grant. */
export function telemetryAccess(request: FastifyRequest, identity: SessionIdentity) {
  const permissions = resolveSessionPermissions(request.authz, identity);
  const accessRevision = createHmac('sha256', accessKey)
    .update(JSON.stringify([request.authz.readContext().subject, identity, permissions]))
    .digest('base64url');

  return { permissions, accessRevision };
}

export function projectTelemetry(
  input: Omit<TelemetrySnapshot, 'accessRevision'>,
  access: ReturnType<typeof telemetryAccess>,
): TelemetrySnapshot {
  const result = { ...input, accessRevision: access.accessRevision };
  if (!access.permissions['view-provider-limits']) {
    result.limits = {
      status: 'unavailable',
      freshness: 'unknown',
      reason: 'NOT_AUTHORIZED',
      refreshable: false,
    };
    result.refresh = {
      ...result.refresh,
      groups: result.refresh.groups.filter((group) => group !== 'limits'),
    };
    if (!result.refresh.groups.length) {
      result.refresh = { state: 'idle', groups: [] };
    }
  }

  if (!access.permissions.manage) {
    result.limits = { ...result.limits, refreshable: false };
    result.context = { ...result.context, refreshable: false };
  }

  return result;
}

/**
 * `GET /api/session-providers/limits`: the providers' shared account limits for choosing an agent,
 * without a Session. Authorized as the catalogue read for the same start; the values additionally
 * require `session.view-provider-limits` at that start's scope (`{projectId}`, or
 * `{projectId, specId}` for a Specification's Session), else every reading is `NOT_AUTHORIZED`.
 * Project mode reads the coordinator's store, demo mode its own catalogue.
 */
export function registerProviderLimitsRoute(
  feature: FastifyInstance,
  projectId: () => string,
  /** `viewer`: the caller sees the values, so an open picker counts as a viewer of them. */
  read: (viewer: boolean) => Promise<ProviderLimits['items']>,
  identity: Parameters<typeof authorizeProviderCatalogue>[2],
) {
  feature.get(
    '/api/session-providers/limits',
    {
      config: { openApiResponses: sessionRouteErrors.providerLimits },
      schema: {
        ...sessionReadDocs.providerLimits,
        querystring: ProviderLimitsQuerySchema,
        response: { 200: ProviderLimitsSchema, ...capabilityRefusal },
      },
    },
    async (request, reply) => {
      request.authz.requireAccess();
      const project = projectId();
      await authorizeProviderCatalogue(request, project, identity);
      const visible = canViewProviderLimits(request, project);
      const items = await read(visible);
      reply.header('Cache-Control', 'no-store');

      return {
        items: items.map((item) =>
          visible
            ? item
            : {
                providerId: item.providerId,
                limits: {
                  status: 'unavailable' as const,
                  freshness: 'unknown' as const,
                  reason: 'NOT_AUTHORIZED' as const,
                  refreshable: false,
                },
              },
        ),
      };
    },
  );
}

/**
 * `POST /api/session-providers/:providerId/limits/check` and `/allow`: the owner's check of the limit
 * that holds a provider's agent, and their permission to start in spite of it; `/withdraw` takes that
 * back. Authorized as the start it is made for, by a caller who may see the limits.
 */
export function registerProviderLimitCheckRoutes(
  feature: FastifyInstance,
  projectId: () => string,
  coordinator: () => SessionCoordinator,
  identity: Parameters<typeof authorizeProviderCatalogue>[2],
) {
  const params = Type.Object(
    { providerId: Type.String({ minLength: 1, maxLength: 128 }) },
    { additionalProperties: false },
  );
  const authorize = async (request: FastifyRequest) => {
    request.authz.requireAccess();
    const sessions = coordinator();
    await authorizeProviderCatalogue(request, projectId(), identity);
    requireProviderLimits(request, projectId());

    return sessions.limitChecks;
  };

  const provider = (request: FastifyRequest) =>
    (request.params as { providerId: string }).providerId;

  for (const action of ['check', 'allow'] as const) {
    feature.post(
      `/api/session-providers/:providerId/limits/${action}`,
      {
        config: { openApiResponses: sessionRouteErrors.providerLimitCheck },
        schema: {
          ...sessionReadDocs[action === 'check' ? 'providerLimitCheck' : 'providerLimitAllow'],
          params,
          querystring: ProviderLimitsQuerySchema,
          response: { 200: ProviderLimitCheckSchema, ...capabilityRefusal },
        },
      },
      async (request) => (await authorize(request))[action](provider(request)),
    );
  }

  feature.post<{ Reply: { 204: undefined } }>(
    '/api/session-providers/:providerId/limits/withdraw',
    {
      config: {
        openApiResponses: {
          204: { description: 'The permission is not in force. No body.' },
          ...sessionRouteErrors.providerLimitWithdraw,
        },
      },
      schema: {
        ...sessionReadDocs.providerLimitWithdraw,
        params,
        querystring: ProviderLimitsQuerySchema,
        body: WithdrawProviderLimitPermissionSchema,
        response: capabilityRefusal,
      },
    },
    async (request, reply) => {
      const checks = await authorize(request);
      const { allowedAt } = request.body as WithdrawProviderLimitPermission;
      await checks.withdraw(provider(request), allowedAt);

      return reply.code(204).send();
    },
  );
}

export function registerTelemetryRoutes(
  feature: FastifyInstance,
  coordinator: () => SessionCoordinator,
  /** `snapshot: false`: another owner (the demo reads) serves the telemetry read. */
  options: { snapshot: boolean } = { snapshot: true },
) {
  const params = Type.Object({ sessionId: SessionIdSchema }, { additionalProperties: false });
  const sid = (request: FastifyRequest) => (request.params as { sessionId: string }).sessionId;
  function access(request: FastifyRequest) {
    return telemetryAccess(request, authorizedIdentity(request, sid(request)));
  }

  if (options.snapshot) {
    feature.get(
      '/api/sessions/:sessionId/telemetry',
      {
        preHandler: (request) => authorizeSession(request, coordinator(), sid(request)),
        config: { openApiResponses: sessionRouteErrors.telemetry },
        schema: {
          ...sessionReadDocs.telemetry,
          params,
          response: { 200: TelemetrySnapshotSchema, 304: Type.Null(), ...capabilityRefusal },
        },
      },
      async (request, reply) => {
        const value = projectTelemetry(
          await coordinator().telemetry.snapshot(sid(request)),
          access(request),
        );
        if (!validateTelemetrySnapshot(value)) {
          throw new SessionError(
            'SESSION_STORE_UNAVAILABLE',
            'Telemetry projection violates its bounded contract.',
          );
        }

        const etag =
          '"' + createHash('sha256').update(JSON.stringify(value)).digest('base64url') + '"';
        reply.header('Cache-Control', 'private, no-cache').header('ETag', etag);
        const supplied = request.headers['if-none-match'];
        if (
          typeof supplied === 'string' &&
          supplied.split(',').some((item) => item.trim() === etag || item.trim() === '*')
        ) {
          return reply.code(304).send();
        }

        return value;
      },
    );
  }

  feature.post(
    '/api/sessions/:sessionId/telemetry/refresh',
    {
      bodyLimit: 4096,
      config: { openApiResponses: sessionRouteErrors.telemetryRefresh },
      preHandler: async (request) => {
        await authorizeSession(request, coordinator(), sid(request));
        const identity = await authorizeSession(request, coordinator(), sid(request), true);
        if ((request.body as RefreshTelemetry).groups.includes('limits')) {
          request.authz.require({
            resource: SessionCapabilities,
            capability: SessionCapabilities.capabilities.ViewProviderLimits,
            scope: sessionScope(identity, SessionCapabilities.capabilities.ViewProviderLimits),
          });
        }
      },
      schema: {
        tags: ['Session Telemetry'],
        summary: 'Refresh the telemetry of a Session',
        description:
          'Schedule a bounded read-only native telemetry refresh for selected groups. Requires session.manage; limits additionally require session.view-provider-limits. Exactly the requested authorized, supported groups are admitted, otherwise 403 or 422 CAPABILITY_UNSUPPORTED (never silently omitted). A 202 receipt means queued/running, not a completed measurement. Deduplicate the same requestId/body per actor and Session for 24 hours; changed body gives 409 IDEMPOTENCY_CONFLICT. Current scheduler supports account-scoped limits only, shared by every Session of the provider account. Within the 30-second account cooldown no new native read starts: after a successful read the request is still accepted and the Session sees the shared account limits; after a failed read, or when refresh capacity is exhausted, 429 and Retry-After. At most 10 seconds native work and one read per binding. Refresh never sends prompts or resumes a Turn.',
        params,
        body: RefreshTelemetrySchema,
        response: {
          ...capabilityRefusal,
          202: RefreshTelemetryReceiptSchema,
          429: Type.Object(
            { error: Type.Literal('rate_limited') },
            { additionalProperties: false },
          ),
        },
      },
    },
    async (request, reply) => {
      try {
        const result = await coordinator().telemetry.refresh(
          sid(request),
          request.authz.readContext().subject,
          request.body as RefreshTelemetry,
        );

        return reply.code(202).send(result);
      } catch (error) {
        if (error instanceof TelemetryRateLimited) {
          return reply
            .header('Retry-After', error.retryAfterSeconds)
            .code(429)
            .send({ error: 'rate_limited' });
        }

        throw error;
      }
    },
  );
}
