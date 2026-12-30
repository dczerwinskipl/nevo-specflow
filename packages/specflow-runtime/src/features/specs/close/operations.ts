import {
  cancelCloseOperation,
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
import type { Closings } from '../closing/closings';
import { specScope } from '../scope';
import {
  answerClose,
  CloseNotFoundError,
  closeResult,
  errors,
  isSettled,
  type CloseAnswerOptions,
} from './answers';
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
  'Continue an unfinished Close from where it stopped, mostly to remove its worktree (cleanup-pending). Needs the permissions of the Close. files replaces the recorded decision about the files of the worktree; while a Close through a pull request is not at the removal yet, it is not used (filesNotUsed). 200 when completed or cleanup-pending, 202 while unsettled. A completed Close answers its result again. A Close through a pull request looks at the Git host now, but never before the retryAt of its standing, and goes on for the caller from then on. A Close with the reason archived-not-merged is not merged this way: start a Worktree Close with a new operationId.';

export interface CloseOperationOptions extends CloseAnswerOptions {
  readonly releaseWorkspace?: ReleaseWorkspace;
  /** What goes on with a Close through a pull request after a request. */
  readonly closings?: Closings;
}

/** The routes of a Close that was started: read it, find an unfinished one, continue it. */
export function registerCloseOperationRoutes(
  app: FastifyInstance,
  options: CloseOperationOptions,
  grants: ReturnType<typeof closeGrants>,
): void {
  const typed = app.withTypeProvider<TypeBoxTypeProvider>();
  const { closings } = options;
  const resume = (
    engine: SpecFlowEngine,
    source: PublicCloseSourceWorkspace,
    operationId: string,
    files: CloseFilesChoice | undefined,
    startedBy?: string,
  ) =>
    whileReleased(options.releaseWorkspace, source, () =>
      resumeCloseOperation(engine, operationId, files, startedBy),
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
        answerClose(options, request, reply, async (engine) => {
          const existing = await allowedClose(request, engine, kind, request.params);
          const {
            integrationRequired: _required,
            sourceWorkspace: _source,
            ...operation
          } = existing;

          return reply.code(200).send(closeResult(operation, request, { closings }));
        }),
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
        answerClose(options, request, reply, async (engine) => {
          const { params, body } = request;
          const { sourceWorkspace, closing } = await allowedClose(request, engine, kind, params);
          const goOn = () =>
            resume(
              engine,
              sourceWorkspace,
              params.operationId,
              body.files,
              request.authz.readContext().subject,
            );
          const result = await (closing && closings
            ? closings.alone(params.operationId, goOn)
            : goOn());
          if (result.kind === 'workspace-close') {
            throw new CloseNotFoundError();
          }

          if (result.closing) {
            closings?.notice([result.closing]);
          }

          return reply
            .code(isSettled(result.status) ? 200 : 202)
            .send(closeResult(result, request, { closings, filesSent: body.files !== undefined }));
        }),
    );
  }

  typed.post(
    '/api/specs/:specId/close/operations/:operationId/cancel',
    {
      preHandler: grants['specification-close'],
      schema: {
        tags: ['Specifications'],
        summary: 'Cancel a Specification close operation that goes through a pull request',
        description:
          'Cancel a Close that waits for its pull request: SpecFlow closes the pull request and the Specification stays open. Needs the permissions of the Close. 200 cancelled when it is over; 202 while the Git host has not confirmed it, and SpecFlow goes on by itself. The merge can still win: closing then goes on, and closedAt says so. 409 CLOSE_ALREADY_MERGING once the merge was asked for or the archive is merged; 409 CLOSE_CONFLICT for a Close without a pull request.',
        params: CloseOperationParamsSchema,
        response: {
          200: contractRef(CloseResultSchema),
          202: contractRef(CloseResultSchema),
          ...errors,
        },
      },
    },
    async (request, reply) =>
      answerClose(options, request, reply, async (engine) => {
        const { params } = request;
        const { operationId } = params;
        await allowedClose(request, engine, 'specification-close', params);
        const cancel = () =>
          cancelCloseOperation(engine, operationId, request.authz.readContext().subject);
        const result = await (closings ? closings.alone(operationId, cancel) : cancel());
        if (result.closing) {
          closings?.notice([result.closing]);
          if (result.closing.isCancelling) {
            closings?.lookAfterCancel(operationId);
          }
        }

        return reply
          .code(isSettled(result.status) ? 200 : 202)
          .send(closeResult(result, request, { closings }));
      }),
  );

  typed.get(
    '/api/specs/:specId/close/pending',
    {
      preHandler: grants['specification-close'],
      schema: {
        tags: ['Specifications'],
        summary: 'Read the unfinished close operation of a Specification',
        description:
          'Read the Close of the Specification that is to be finished: one that stopped on its way, one whose archive is not merged (reason archived-not-merged; a new Worktree Close merges it), a closed one whose worktree is still on disk (cleanup-pending), or one that goes through a pull request (closing). operation is absent when there is none. Otherwise its kind names the resume route: specification-close, worktree-close or workspace-close. Needs the permission to close the Specification and the permissions of the recorded Close. It changes nothing.',
        params: CloseSpecParamsSchema,
        response: { 200: PendingCloseSchema, ...errors },
      },
    },
    async (request, reply) =>
      answerClose(options, request, reply, async (engine) => {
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

        return reply.code(200).send({ operation: closeResult(operation, request, { closings }) });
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
      answerClose(options, request, reply, async (engine) =>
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
      answerClose(options, request, reply, async (engine) => {
        const { params, body } = request;
        await allowedWorkspaceClose(request, engine, params);
        const { sourceWorkspace } = await planPublicWorkspaceCloseOperation(engine, params);
        const result = await resume(engine, sourceWorkspace, params.operationId, body.files);
        if (result.kind !== 'workspace-close') {
          throw new CloseNotFoundError();
        }

        return reply.code(isSettled(result.status) ? 200 : 202).send(toWire(result));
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
