import {
  inspectPublicCloseOperation,
  inspectPublicWorkspaceCloseOperation,
  pendingCloseOperation,
  planPublicWorkspaceCloseOperation,
  resumeCloseOperation,
  type PublicCloseInspection,
  type PublicCloseSourceWorkspace,
  type SpecFlowEngine,
} from '@nevo/specflow-engine';
import {
  CloseOperationParamsSchema,
  CloseResultSchema,
  CloseSpecParamsSchema,
  CloseWorkspaceOperationParamsSchema,
  CloseWorkspaceResultSchema,
  PendingCloseSchema,
  ResumeCloseRequestSchema,
  SpecCapabilities,
  type CloseFilesChoice,
} from '@nevo/specflow-contracts/specs';
import type { TypeBoxTypeProvider } from '@fastify/type-provider-typebox';
import type { FastifyInstance, FastifyRequest } from 'fastify';

import { contractRef } from '../../../server/shared-contracts';
import { toWire } from '../../workflow/wire';
import { specScope } from '../scope';
import { answerClose, CloseNotFoundError, closeResult, errors, isClosed } from './answers';
import {
  projectIntegrationAllowed,
  projectWorkspaceCloseAllowed,
  type closeGrants,
  type SpecCloseKind,
} from './authorization';
import { whileReleased, type ReleaseWorkspace } from './release-workspace';

const READ_DESCRIPTION =
  'Read what is recorded about a Close. It changes nothing; the resume route of the operation continues it.';
const RESUME_DESCRIPTION =
  'Continue an unfinished Close from where it stopped, mostly to remove its worktree (cleanup-pending). Needs the permissions of the Close. files replaces the recorded decision about the files of the worktree. 200 when completed or cleanup-pending, 202 while unsettled. A completed Close answers its result again. A Close with the reason archived-not-merged is not merged this way: start a Worktree Close with a new operationId.';

export interface CloseOperationOptions {
  readonly engine?: SpecFlowEngine;
  readonly releaseWorkspace?: ReleaseWorkspace;
}

/** The routes of a Close that was started: read it, find an unfinished one, continue it. */
export function registerCloseOperationRoutes(
  app: FastifyInstance,
  options: CloseOperationOptions,
  grants: ReturnType<typeof closeGrants>,
): void {
  const typed = app.withTypeProvider<TypeBoxTypeProvider>();
  const resume = (
    engine: SpecFlowEngine,
    source: PublicCloseSourceWorkspace,
    operationId: string,
    files: CloseFilesChoice | undefined,
  ) =>
    whileReleased(options.releaseWorkspace, source, () =>
      resumeCloseOperation(engine, operationId, files),
    );

  for (const kind of ['worktree-close', 'specification-close'] as const) {
    const worktree = kind === 'worktree-close';
    const url = `/api/specs/:specId/${worktree ? 'worktree/' : ''}close/operations/:operationId`;
    const preHandler = grants[kind];
    const tags = [worktree ? 'Workspaces' : 'Specifications'];
    const name = worktree ? 'worktree' : 'Specification';

    typed.get(
      url,
      {
        preHandler,
        schema: {
          tags,
          summary: `Read a ${name} close operation`,
          description: READ_DESCRIPTION,
          params: CloseOperationParamsSchema,
          response: { 200: contractRef(CloseResultSchema), ...errors },
        },
      },
      async (request, reply) =>
        answerClose(options.engine, request, reply, async (engine) =>
          reply.code(200).send(toWire(await allowedClose(request, engine, kind, request.params))),
        ),
    );

    typed.post(
      url + '/resume',
      {
        preHandler,
        schema: {
          tags,
          summary: `Continue a ${name} close operation`,
          description: RESUME_DESCRIPTION,
          params: CloseOperationParamsSchema,
          body: ResumeCloseRequestSchema,
          response: {
            200: contractRef(CloseResultSchema),
            202: contractRef(CloseResultSchema),
            ...errors,
          },
        },
      },
      async (request, reply) =>
        answerClose(options.engine, request, reply, async (engine) => {
          const { params, body } = request;
          const { sourceWorkspace } = await allowedClose(request, engine, kind, params);
          const result = await resume(engine, sourceWorkspace, params.operationId, body.files);
          if (result.kind === 'workspace-close') {
            throw new CloseNotFoundError();
          }

          return reply
            .code(isClosed(result.status) ? 200 : 202)
            .send(closeResult(result, request.log));
        }),
    );
  }

  typed.get(
    '/api/specs/:specId/close/pending',
    {
      preHandler: grants['specification-close'],
      schema: {
        tags: ['Specifications'],
        summary: 'Read the unfinished close operation of a Specification',
        description:
          'Read the Close of the Specification that is to be finished: one that stopped on its way, one whose archive is not merged (reason archived-not-merged; a new Worktree Close merges it), or a closed one whose worktree is still on disk (cleanup-pending). operation is absent when there is none. Otherwise its kind names the resume route: specification-close, worktree-close or workspace-close. Needs the permission to close the Specification and the permissions of the recorded Close. It changes nothing.',
        params: CloseSpecParamsSchema,
        response: { 200: PendingCloseSchema, ...errors },
      },
    },
    async (request, reply) =>
      answerClose(options.engine, request, reply, async (engine) => {
        const pending = await pendingCloseOperation(engine, request.params.specId);
        if (!pending) {
          return reply.code(200).send({});
        }

        if (pending.kind === 'workspace-close') {
          projectWorkspaceCloseAllowed(request, engine);
          projectIntegrationAllowed(request, engine);

          return reply.code(200).send({ operation: toWire(pending) });
        }

        if (pending.kind === 'worktree-close') {
          request.authz.require({
            resource: SpecCapabilities,
            capability: SpecCapabilities.capabilities.CloseWorktree,
            scope: specScope(engine.context.project.projectId, request.params.specId),
          });
        }

        const { integrationRequired, sourceWorkspace: _source, ...operation } = pending;
        if (integrationRequired) {
          projectIntegrationAllowed(request, engine);
        }

        return reply.code(200).send({ operation: closeResult(operation, request.log) });
      }),
  );

  const workspaceUrl = '/api/workspaces/:workspaceId/close/operations/:operationId';
  typed.get(
    workspaceUrl,
    {
      schema: {
        tags: ['Workspaces'],
        summary: 'Read a workspace close operation',
        description: READ_DESCRIPTION,
        params: CloseWorkspaceOperationParamsSchema,
        response: { 200: contractRef(CloseWorkspaceResultSchema), ...errors },
      },
    },
    async (request, reply) =>
      answerClose(options.engine, request, reply, async (engine) =>
        reply.code(200).send(toWire(await allowedWorkspaceClose(request, engine, request.params))),
      ),
  );

  typed.post(
    workspaceUrl + '/resume',
    {
      schema: {
        tags: ['Workspaces'],
        summary: 'Continue a workspace close operation',
        description: RESUME_DESCRIPTION,
        params: CloseWorkspaceOperationParamsSchema,
        body: ResumeCloseRequestSchema,
        response: {
          200: contractRef(CloseWorkspaceResultSchema),
          202: contractRef(CloseWorkspaceResultSchema),
          ...errors,
        },
      },
    },
    async (request, reply) =>
      answerClose(options.engine, request, reply, async (engine) => {
        const { params, body } = request;
        await allowedWorkspaceClose(request, engine, params);
        const { sourceWorkspace } = await planPublicWorkspaceCloseOperation(engine, params);
        const result = await resume(engine, sourceWorkspace, params.operationId, body.files);
        if (result.kind !== 'workspace-close') {
          throw new CloseNotFoundError();
        }

        return reply.code(isClosed(result.status) ? 200 : 202).send(toWire(result));
      }),
  );
}

/** The recorded Close, for a person who may run it. The Specification grant was checked before. */
async function allowedClose(
  request: FastifyRequest,
  engine: SpecFlowEngine,
  kind: SpecCloseKind,
  { specId, operationId }: { readonly specId: string; readonly operationId: string },
): Promise<PublicCloseInspection> {
  if (kind === 'worktree-close') {
    projectIntegrationAllowed(request, engine);
  }

  const existing = await inspectPublicCloseOperation(engine, operationId);
  if (existing?.specId !== specId || existing.kind !== kind) {
    throw new CloseNotFoundError();
  }

  if (existing.integrationRequired) {
    projectIntegrationAllowed(request, engine);
  }

  return existing;
}

async function allowedWorkspaceClose(
  request: FastifyRequest,
  engine: SpecFlowEngine,
  { workspaceId, operationId }: { readonly workspaceId: string; readonly operationId: string },
) {
  projectWorkspaceCloseAllowed(request, engine);
  projectIntegrationAllowed(request, engine);
  const existing = await inspectPublicWorkspaceCloseOperation(engine, operationId, workspaceId);
  if (!existing) {
    throw new CloseNotFoundError();
  }

  return existing;
}
