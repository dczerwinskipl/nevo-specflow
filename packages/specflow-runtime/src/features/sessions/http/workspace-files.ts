import { Readable } from 'node:stream';
import type {
  FastifyInstance,
  FastifyReply,
  FastifyRequest,
  HookHandlerDoneFunction,
  RawServerBase,
} from 'fastify';
import { Type } from 'typebox';
import {
  AuthenticationRequiredErrorResponseSchema,
  AuthorizationForbiddenErrorResponseSchema,
} from '@nevo/specflow-contracts/authorization';
import { SessionIdSchema } from '@nevo/specflow-contracts/sessions';
import {
  WorkspaceFileContentSchema,
  WorkspaceFileErrorSchema,
  WorkspaceFileQuerySchema,
  WorkspaceFileRawQuerySchema,
  type WorkspaceFileErrorCode,
  type WorkspaceFileQuery,
  type WorkspaceFileRawQuery,
} from '@nevo/specflow-contracts/workspaces';
import {
  inspectWorkspaceForRead,
  readRegistrySnapshot,
  type SpecFlowEngine,
} from '@nevo/specflow-engine';
import { contractRef } from '../../../server/shared-contracts';
import {
  readWorkspaceFilePreview,
  readWorkspaceFileRaw,
} from '../../workspaces/files/read-workspace-file';
import type { SessionCoordinator } from '../lifecycle/coordinator';
import { recordedIdentity } from '../effects/engine';
import type { SessionIdentity } from '../persistence/protocol';
import { authorizedIdentity, authorizeSession } from './authorization';

const ERROR_STATUS = {
  WORKSPACE_FILE_INVALID_PATH: 400,
  WORKSPACE_FILE_ACCESS_DENIED: 403,
  WORKSPACE_FILE_NOT_FOUND: 404,
  WORKSPACE_UNAVAILABLE: 409,
  WORKSPACE_FILE_TOO_LARGE: 413,
} as const satisfies Record<WorkspaceFileErrorCode, number>;

function noStore(
  _request: FastifyRequest,
  reply: FastifyReply,
  done: HookHandlerDoneFunction,
): void {
  reply.header('Cache-Control', 'no-store');
  done();
}

function contentDispositionValue(disposition: 'inline' | 'attachment', filename: string): string {
  const asciiFallback = filename.replace(/[^\x20-\x7E]/g, '_').replace(/["\\;\r\n]/g, '_');
  const encoded = encodeURIComponent(filename);

  return `${disposition}; filename="${asciiFallback || 'file'}"; filename*=UTF-8''${encoded}`;
}

export async function resolveSessionWorkspaceRoot(
  identity: SessionIdentity,
  options: {
    readonly engine?: SpecFlowEngine;
    readonly fallbackWorkspace?: string;
    readonly inspectWorkspace?: typeof inspectWorkspaceForRead;
    readonly recordedWorkspaceIdentity?: string;
    readonly resolveRecordedIdentity?: (
      engine: SpecFlowEngine,
      workspace: { workspaceId: string; root: string },
    ) => string;
  },
): Promise<
  | { readonly ok: true; readonly root: string }
  | { readonly ok: false; readonly code: 'WORKSPACE_UNAVAILABLE'; readonly message: string }
> {
  if (options.engine) {
    try {
      const registry = await readRegistrySnapshot(options.engine);
      const inspect = options.inspectWorkspace ?? inspectWorkspaceForRead;
      const identityOf = options.resolveRecordedIdentity ?? recordedIdentity;

      let workspaceId: string | undefined;
      if (options.recordedWorkspaceIdentity) {
        // Authoritative execution workspace: never fall back to current spec binding or primary.
        const matched = registry.workspaces.find(
          (w) => identityOf(options.engine!, w) === options.recordedWorkspaceIdentity,
        );
        if (!matched) {
          return {
            ok: false,
            code: 'WORKSPACE_UNAVAILABLE',
            message: 'The session workspace is unavailable.',
          };
        }

        workspaceId = matched.workspaceId;
      } else if (identity.specId) {
        // Associated session before its first recorded Turn: require its Specification's binding,
        // never silently falling back to the primary checkout when the binding is absent.
        const binding = registry.specBindings.find((b) => b.specId === identity.specId);
        if (!binding) {
          return {
            ok: false,
            code: 'WORKSPACE_UNAVAILABLE',
            message: 'The session workspace is unavailable.',
          };
        }

        workspaceId = binding.workspaceId;
      } else {
        workspaceId = registry.primaryWorkspaceId;
      }

      const inspected = await inspect(options.engine, workspaceId);
      if (inspected.status !== 'available') {
        return {
          ok: false,
          code: 'WORKSPACE_UNAVAILABLE',
          message: 'The session workspace is unavailable.',
        };
      }

      return { ok: true, root: inspected.root };
    } catch {
      return {
        ok: false,
        code: 'WORKSPACE_UNAVAILABLE',
        message: 'The session workspace is unavailable.',
      };
    }
  }

  if (options.fallbackWorkspace) {
    return { ok: true, root: options.fallbackWorkspace };
  }

  return {
    ok: false,
    code: 'WORKSPACE_UNAVAILABLE',
    message: 'The session workspace is unavailable.',
  };
}

const SessionParamsSchema = Type.Object(
  { sessionId: SessionIdSchema },
  { additionalProperties: false },
);

const workspaceFileErrorResponses = {
  400: WorkspaceFileErrorSchema,
  401: contractRef(AuthenticationRequiredErrorResponseSchema),
  403: Type.Union([
    contractRef(AuthorizationForbiddenErrorResponseSchema),
    WorkspaceFileErrorSchema,
  ]),
  404: WorkspaceFileErrorSchema,
  409: WorkspaceFileErrorSchema,
  413: WorkspaceFileErrorSchema,
} as const;

export function registerSessionWorkspaceFileRoutes<RawServer extends RawServerBase>(
  app: FastifyInstance<RawServer>,
  options: {
    readonly coordinator: SessionCoordinator;
    readonly engine?: SpecFlowEngine;
    readonly fallbackWorkspace?: string;
    readonly inspectWorkspace?: typeof inspectWorkspaceForRead;
    readonly resolveRecordedIdentity?: (
      engine: SpecFlowEngine,
      workspace: { workspaceId: string; root: string },
    ) => string;
  },
): void {
  const { coordinator } = options;
  const server = app as unknown as FastifyInstance;

  async function resolveWorkspaceForSession(identity: SessionIdentity) {
    const recorded = await coordinator.store.call<{ nativeWorkspaceIdentity?: string }>({
      op: 'workspace-identity',
      sessionId: identity.sessionId,
    });

    return resolveSessionWorkspaceRoot(identity, {
      ...options,
      ...(recorded.nativeWorkspaceIdentity
        ? { recordedWorkspaceIdentity: recorded.nativeWorkspaceIdentity }
        : {}),
    });
  }

  server.get(
    '/api/sessions/:sessionId/workspace/file',
    {
      onRequest: noStore,
      preHandler: (request) =>
        authorizeSession(request, coordinator, (request.params as { sessionId: string }).sessionId),
      schema: {
        tags: ['Sessions'],
        summary: 'Read a workspace file referenced in a Session',
        description:
          'Resolves the file against the authoritative workspace of the Session (never falling back to another checkout), enforces boundary, symlink, built-in and .nevoignore exclusions, and returns read-only preview metadata and text content.',
        params: SessionParamsSchema,
        querystring: WorkspaceFileQuerySchema,
        response: {
          200: WorkspaceFileContentSchema,
          ...workspaceFileErrorResponses,
        },
      },
    },
    async (request, reply) => {
      const { sessionId } = request.params as { sessionId: string };
      const { path } = request.query as WorkspaceFileQuery;
      const identity = authorizedIdentity(request, sessionId);

      const workspace = await resolveWorkspaceForSession(identity);
      if (!workspace.ok) {
        return reply.code(ERROR_STATUS[workspace.code]).send({
          error: workspace.message,
          code: workspace.code,
        });
      }

      const result = await readWorkspaceFilePreview(workspace.root, path);
      if (!result.ok) {
        return reply.code(ERROR_STATUS[result.code]).send({
          error: result.message,
          code: result.code,
        });
      }

      return reply.code(200).send(result.file);
    },
  );

  server.get(
    '/api/sessions/:sessionId/workspace/file/raw',
    {
      onRequest: noStore,
      preHandler: (request) =>
        authorizeSession(request, coordinator, (request.params as { sessionId: string }).sessionId),
      config: { openApiBinaryResponse: true },
      schema: {
        tags: ['Sessions'],
        summary: 'Download or preview raw bytes of a workspace file in a Session',
        description:
          'Applies the same workspace resolution and security exclusions as the preview endpoint. Never executes HTML/SVG; non-image downloads are served as attachment.',
        params: SessionParamsSchema,
        querystring: WorkspaceFileRawQuerySchema,
        response: {
          200: Type.Any(),
          ...workspaceFileErrorResponses,
        },
      },
    },
    async (request, reply) => {
      const { sessionId } = request.params as { sessionId: string };
      const { path, download } = request.query as WorkspaceFileRawQuery;
      const identity = authorizedIdentity(request, sessionId);

      const workspace = await resolveWorkspaceForSession(identity);
      if (!workspace.ok) {
        return reply.code(ERROR_STATUS[workspace.code]).send({
          error: workspace.message,
          code: workspace.code,
        });
      }

      const result = await readWorkspaceFileRaw(workspace.root, path);
      if (!result.ok) {
        return reply.code(ERROR_STATUS[result.code]).send({
          error: result.message,
          code: result.code,
        });
      }

      const asAttachment = download === true || !result.isValidatedImage;
      reply.header('X-Content-Type-Options', 'nosniff');
      reply.header('Content-Security-Policy', "default-src 'none'; sandbox");
      reply.header(
        'Content-Disposition',
        contentDispositionValue(asAttachment ? 'attachment' : 'inline', result.name),
      );
      reply.header('Content-Type', asAttachment ? 'application/octet-stream' : result.mediaType);

      return reply.code(200).send(Readable.from(result.data));
    },
  );
}
