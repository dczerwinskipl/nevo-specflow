import { randomUUID } from 'node:crypto';

import {
  closeSpecificationOperation,
  closeWorktreeOperation,
  closeWorkspaceOperation,
  planPublicWorkspaceCloseOperation,
  previewPublicCloseOperation,
  previewPublicWorkspaceCloseOperation,
  readRegistrySnapshot,
} from '@nevo/specflow-engine';
import {
  CloseOccupancySchema,
  CloseWorktreePreviewQuerySchema,
  CloseSpecificationPreviewQuerySchema,
  ClosePreviewSchema,
  CloseResultSchema,
  CloseSpecParamsSchema,
  CloseSpecificationRequestSchema,
  CloseWorktreeRequestSchema,
  CloseWorkspaceParamsSchema,
  CloseWorkspacePreviewSchema,
  CloseWorkspaceResultSchema,
  type CloseFilesChoice,
} from '@nevo/specflow-contracts/specs';
import type { TypeBoxTypeProvider } from '@fastify/type-provider-typebox';
import type { FastifyPluginCallback } from 'fastify';

import { contractRef } from '../../../server/shared-contracts';
import type { LastMergedChangesOf } from '../branch-update/reads';
import type { Closings } from '../closing/closings';
import { seesRepository } from '../closing/shown';
import { toWire } from '../../workflow/wire';
import { answerClose, closeResult, errors, isSettled, type CloseAnswerOptions } from './answers';
import {
  authorizedPlan,
  closeGrants,
  projectIntegrationAllowed,
  projectWorkspaceCloseAllowed,
} from './authorization';
import { requestToClose, type OpenChangeRequestOf } from './open-request';
import { registerCloseOperationRoutes } from './operations';
import {
  assertNoRunningTurns,
  specificationOccupancy,
  viewableBlockers,
  whileReleased,
  type ReleaseWorkspace,
  type RunningSessions,
} from './release-workspace';

export type { ReleaseWorkspace, RunningSessions } from './release-workspace';
export { WorkspaceBusyError } from './release-workspace';

export interface SpecsCloseEndpointOptions extends CloseAnswerOptions {
  readonly releaseWorkspace?: ReleaseWorkspace;
  /** The Sessions whose Turn runs in a workspace now: a preview refuses while there are any. */
  readonly runningSessions?: RunningSessions;
  /** What goes on with a Close through a pull request after the request that started it. */
  readonly closings?: Closings;
  /** The merged pull requests of the branch, as the host said last: a preview names the newest. */
  readonly lastMergedChanges?: LastMergedChangesOf;
  /** A preview names the one the Close closes. */
  readonly openChangeRequest?: OpenChangeRequestOf;
}

export const specsCloseEndpoint: FastifyPluginCallback<SpecsCloseEndpointOptions> = (
  app,
  options,
  done,
) => {
  const typed = app.withTypeProvider<TypeBoxTypeProvider>();
  const projectId = () => options.engine?.context.project.projectId;
  const grants = closeGrants(projectId);

  for (const kind of ['worktree-close', 'specification-close'] as const) {
    const url =
      kind === 'worktree-close' ? '/api/specs/:specId/worktree/close' : '/api/specs/:specId/close';
    const preHandler = grants[kind];
    const worktree = kind === 'worktree-close';
    const tags = [worktree ? 'Workspaces' : 'Specifications'];
    typed.post(
      url,
      {
        preHandler,
        schema: {
          tags,
          summary: worktree
            ? 'Close the linked worktree of a Specification'
            : 'Close a Specification',
          description: worktree
            ? 'Close the linked worktree associated with one Specification. Optional finishAfterExternalMerge:true is a person-initiated assertion of a previous external merge; the Engine proves whole-branch content equivalence before disposing without a second merge commit. The same flag is not accepted by Specification Close. Refusals include 409 CLOSE_EXTERNAL_MERGE_MISMATCH and 409 CLOSE_FILES_NEED_DECISION, with the files of the worktree that files has to decide about. Once merged, a worktree that cannot be removed yet is 200 cleanup-pending; the same operation id finishes it. Git-off projects cannot close worktrees.'
            : 'Close (archive) a single Specification under its workflow gate, using the project Git policy and durable Engine journal. Optional integrateToTargetBranch:false archives without integration; Git-off mode supports archive-only even in a linked checkout, without a Git commit. The request never accepts finishAfterExternalMerge. A successful settled result is 200, also cleanup-pending (closed, its worktree still on disk; the same operation id finishes it), an unsettled operation 202. In a project whose branches are merged through pull requests the branch of the Specification has to be merged there first (422 CLOSE_PREFLIGHT, notIntegrated says what to do); the Close then opens a pull request with nothing but the archive and answers 202 while it waits for the checks and rules of the repository. The Runtime goes on with it by itself; closing in the answer and GET /api/specs/{specId}/closing say how it stands, and files is kept for the removal of the worktree. A worktree with files to decide about is 409 CLOSE_FILES_NEED_DECISION. Workflow/Session blockers are 409 CLOSE_BLOCKED; set-aside agent work, which a Close never deletes, is 409 CLOSE_SET_ASIDE_WORK; document commits pending are 409 DOCUMENT_COMMITS_PENDING; ordinary repository blockers are 422 CLOSE_PREFLIGHT. Do not retry uncertain Git effects with a different operationId.',
          params: CloseSpecParamsSchema,
          body:
            kind === 'worktree-close'
              ? CloseWorktreeRequestSchema
              : CloseSpecificationRequestSchema,
          response: {
            200: contractRef(CloseResultSchema),
            202: contractRef(CloseResultSchema),
            ...errors,
          },
        },
      },
      async (request, reply) =>
        answerClose(options, request, reply, async (engine) => {
          const { specId } = request.params;
          const body = request.body as {
            operationId: string;
            integrateToTargetBranch?: boolean;
            finishAfterExternalMerge?: boolean;
            securedWork?: readonly { ref: string; sha: string }[];
            files?: CloseFilesChoice;
          };
          const files = body.files === undefined ? {} : { files: body.files };
          const plan = await authorizedPlan(
            request,
            engine,
            kind,
            specId,
            body.operationId,
            body.integrateToTargetBranch,
            body.finishAfterExternalMerge,
            // The admission commits the queued document changes first; the authorization plan must too.
            { flushDocumentCommits: true },
          );
          const close = () =>
            whileReleased(options.releaseWorkspace, plan.sourceWorkspace, () =>
              kind === 'worktree-close'
                ? closeWorktreeOperation(engine, {
                    specId,
                    operationId: body.operationId,
                    ...(body.finishAfterExternalMerge === undefined
                      ? {}
                      : { finishAfterExternalMerge: body.finishAfterExternalMerge }),
                    ...files,
                  })
                : // Specification Close never accepts finishAfterExternalMerge (owner decision
                  // 2026-11-20); the schema already rejects a body that sends it.
                  closeSpecificationOperation(engine, {
                    specId,
                    operationId: body.operationId,
                    ...(body.integrateToTargetBranch === undefined
                      ? {}
                      : { integrateToTargetBranch: body.integrateToTargetBranch }),
                    // What the owner was shown: Close deletes exactly that (ADR 0037).
                    ...(body.securedWork === undefined ? {} : { securedWork: body.securedWork }),
                    ...files,
                    startedBy: request.authz.readContext().subject,
                  }),
            );
          const { closings } = options;
          const result =
            plan.via !== undefined && closings
              ? await closings.alone(body.operationId, close)
              : await close();

          return reply
            .code(isSettled(result.status) ? 200 : 202)
            .send(closeResult(result, request, { closings }));
        }),
    );

    typed.get(
      url + '/preview',
      {
        preHandler,
        schema: {
          tags,
          summary: worktree
            ? 'Preview closing the linked worktree of a Specification'
            : 'Preview closing a Specification',
          description: worktree
            ? 'Read-only preview of worktree disposal; optional finishAfterExternalMerge query value must be the literal string true. When selected, merge status already-merged-externally describes the chosen mode, not verified Git equivalence; actual Close proves it. Git-off worktrees cannot be closed.'
            : 'Read-only preview of Specification Close; shows integration intent, merge facts or blockers without mutating Git. Optional integrateToTargetBranch determines archive-only vs integrate; finishAfterExternalMerge is rejected at the schema boundary. Preview is advisory, not proof of future admission. Workflow blockers, running linked-checkout Sessions and pending document commits may prevent Close. No default integration branch is guessed.',
          params: CloseSpecParamsSchema,
          querystring: worktree
            ? CloseWorktreePreviewQuerySchema
            : CloseSpecificationPreviewQuerySchema,
          response: { 200: contractRef(ClosePreviewSchema), ...errors },
        },
      },
      async (request, reply) =>
        answerClose(options, request, reply, async (engine) => {
          const { specId } = request.params;
          // The schema is chosen per `kind` above, so its static type cannot be inferred here.
          const query = request.query as {
            integrateToTargetBranch?: 'true' | 'false';
            finishAfterExternalMerge?: 'true';
          };
          const integrateToTargetBranch =
            query.integrateToTargetBranch === undefined
              ? undefined
              : query.integrateToTargetBranch === 'true';
          const finishAfterExternalMerge = query.finishAfterExternalMerge === 'true';
          // A fresh operation id: the read-only preview with its merge facts, never a journal.
          // finishAfterExternalMerge changes the previewed merge shape (no merge at all, instead of
          // an ordinary integration), so it is forwarded for Worktree Close. The Specification Close
          // preview query schema has no such field at all (owner decision 2026-11-20, same as its
          // request body): a preview request that sends it is rejected 400 at the schema boundary,
          // never silently ignored.
          const preview = await previewPublicCloseOperation(
            engine,
            kind === 'worktree-close'
              ? {
                  kind,
                  operationId: randomUUID(),
                  specId,
                  ...(finishAfterExternalMerge ? { finishAfterExternalMerge } : {}),
                }
              : {
                  kind,
                  operationId: randomUUID(),
                  specId,
                  ...(integrateToTargetBranch === undefined ? {} : { integrateToTargetBranch }),
                },
          );
          if (preview.integrationRequired) {
            projectIntegrationAllowed(request, engine);
          }

          await assertNoRunningTurns(options.runningSessions, preview.sourceWorkspace);
          // Together: each can wait a moment for the host.
          const [merged = [], stillOpen] =
            preview.via === undefined
              ? []
              : await Promise.all([
                  options.lastMergedChanges?.(specId),
                  seesRepository(request.authz, projectId())
                    ? options.openChangeRequest?.(specId)
                    : undefined,
                ]);
          const open = await requestToClose(engine, preview, stillOpen, merged);

          return reply.code(200).send({
            ...toWire(preview),
            ...(merged[0] ? { mergedRequest: { reference: merged[0].reference } } : {}),
            ...(open ? { openChangeRequest: open } : {}),
          });
        }),
    );
  }

  // A Close the workflow blocks is not planned: its dialog reads what else holds the checkout here.
  typed.get(
    '/api/specs/:specId/close/occupancy',
    {
      preHandler: grants['specification-close'],
      schema: {
        tags: ['Specifications'],
        summary:
          'Read the agent Session Turns that keep a Specification Close from removing its worktree',
        description:
          'Read agent Session Turns holding the linked checkout a Specification Close might remove, without planning Close or touching Git. Empty blockers for no active Turns or a Specification in the primary checkout. Useful alongside workflow Close blockers; removing an occupied linked checkout is refused.',
        params: CloseSpecParamsSchema,
        response: { 200: CloseOccupancySchema, ...errors },
      },
    },
    async (request, reply) =>
      answerClose(options, request, reply, async (engine) => {
        const registry = await readRegistrySnapshot(engine);

        const blockers = await specificationOccupancy(
          registry,
          request.params.specId,
          options.runningSessions,
        );

        return reply.code(200).send({
          blockers: await viewableBlockers(blockers, request, options.viewableSessions),
        });
      }),
  );

  // Workspace scope is not an alias for an arbitrary Spec ID. Authorization
  // runs BEFORE the read-only preview or journal inspection: unauthorized
  // callers cannot enumerate any canonical workspace occupant.
  typed.get(
    '/api/workspaces/:workspaceId/close/preview',
    {
      schema: {
        tags: ['Workspaces'],
        summary: 'Preview closing a workspace',
        description:
          'Read-only preview of closing one whole registered workspace: identifies all canonical Specification occupants and integration destination. Project-wide Git close-workspace and integrate are required before exposing occupants. It is not permission to close only one shared Specification; previews cannot promise future mutation success.',
        params: CloseWorkspaceParamsSchema,
        response: { 200: CloseWorkspacePreviewSchema, ...errors },
      },
    },
    async (request, reply) =>
      answerClose(options, request, reply, async (engine) => {
        projectWorkspaceCloseAllowed(request, engine);
        projectIntegrationAllowed(request, engine);

        const plan = await previewPublicWorkspaceCloseOperation(engine, {
          workspaceId: request.params.workspaceId,
          operationId: randomUUID(),
        });
        await assertNoRunningTurns(options.runningSessions, plan.sourceWorkspace);

        return reply.code(200).send(toWire(plan));
      }),
  );

  typed.post(
    '/api/workspaces/:workspaceId/close',
    {
      schema: {
        tags: ['Workspaces'],
        summary: 'Close a workspace',
        description:
          'Close and integrate an entire registered linked workspace including all its canonical Specifications. Requires project-wide Git close-workspace and integrate. Uses durable operationId, safe whole-branch integration, group rebind and disposal; 200 when completed or cleanup-pending (closed, its worktree still on disk), 202 while unsettled. Git off refuses 400 CLOSE_INVALID. Mutation never drops unrelated workspace contents or active Session Turns.',
        params: CloseWorkspaceParamsSchema,
        body: CloseWorktreeRequestSchema,
        response: {
          200: contractRef(CloseWorkspaceResultSchema),
          202: contractRef(CloseWorkspaceResultSchema),
          ...errors,
        },
      },
    },
    async (request, reply) =>
      answerClose(options, request, reply, async (engine) => {
        projectWorkspaceCloseAllowed(request, engine);
        projectIntegrationAllowed(request, engine);
        const params = {
          workspaceId: request.params.workspaceId,
          operationId: request.body.operationId,
        };
        // A retry uses the stored immutable plan, not a client supplied list.
        const plan = await planPublicWorkspaceCloseOperation(engine, params, {
          flushDocumentCommits: true,
        });
        const result = await whileReleased(options.releaseWorkspace, plan.sourceWorkspace, () =>
          closeWorkspaceOperation(engine, {
            ...params,
            ...(request.body.files === undefined ? {} : { files: request.body.files }),
          }),
        );

        return reply.code(isSettled(result.status) ? 200 : 202).send(toWire(result));
      }),
  );

  registerCloseOperationRoutes(app, options, grants);

  done();
};
