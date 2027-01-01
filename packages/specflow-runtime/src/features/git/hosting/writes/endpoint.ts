import type { TypeBoxTypeProvider } from '@fastify/type-provider-typebox';
import type { Scope } from '@nevo/authorization';
import { RepositoryCapabilities } from '@nevo/specflow-contracts/documents';
import {
  BranchUpdateSpecParamsSchema,
  ChangeRequestCreationParamsSchema,
  ChangeRequestCreationProgressSchema,
  CreateChangeRequestRequestSchema,
  CreateChangeRequestResultSchema,
  MergeChangeRequestRequestSchema,
  MergeChangeRequestResultSchema,
  NewChangeRequestSchema,
  ReadyChangeRequestResultSchema,
} from '@nevo/specflow-contracts/specs';
import type { SpecFlowEngine } from '@nevo/specflow-engine';
import type { FastifyPluginCallback, FastifyReply, FastifyRequest } from 'fastify';
import { Type } from 'typebox';

import { requireCapability } from '../../../auth';
import {
  authorizeCheckout,
  SpecCapabilities,
  specScope,
  type ProjectIdSource,
} from '../../../specs';
import { CHANGE_REQUEST_NUMBER } from '../answer';
import type { ChangeRequestSource } from '../source';
import {
  answerWrite,
  assertMessageFits,
  markReadyOf,
  mergeOf,
  newChangeRequestOf,
  NOT_FETCHED,
  readyHost,
  WRITE_ERRORS,
} from './actions';
import { createChangeRequest, CreationRefusedError } from './create';
import { creationStages } from './creation-stages';

export interface ChangeRequestWritesOptions {
  /** Absent (the demo): the writes answer 503. */
  readonly engine?: SpecFlowEngine;
  readonly source?: ChangeRequestSource;
  readonly projectId: ProjectIdSource;
}

const NumberParamsSchema = Type.Object({
  ...BranchUpdateSpecParamsSchema.properties,
  number: Type.String({ pattern: CHANGE_REQUEST_NUMBER }),
});

const needs = (capability: string) =>
  ` Needs \`${capability}\` on every Specification of the checkout, and \`repository.view\` at the project scope \`{projectId}\`.`;
const PUSH_ACCESS = needs('spec.push-branch');

/**
 * What SpecFlow writes to the Git host for the user (ADR 0048): a new change request with the push it
 * needs, the end of a draft, and a merge. The first two have the rights of a push and the last one its
 * own, so agents have no way to them. Each result of the host is a part of a 200; a refusal means that
 * it was not asked for the write. Commits that were pushed for a new change request stay on the remote.
 */
export const changeRequestWritesEndpoint: FastifyPluginCallback<ChangeRequestWritesOptions> = (
  app,
  { engine, source, projectId },
  done,
) => {
  const typed = app.withTypeProvider<TypeBoxTypeProvider>();

  const projectScope = (): Scope => {
    const project = projectId();

    return project === undefined ? {} : { projectId: project };
  };

  const requires = (capability: 'PushBranch' | 'MergeChangeRequest') => [
    requireCapability({
      resource: SpecCapabilities,
      capability: SpecCapabilities.capabilities[capability],
      scope: (request) =>
        specScope(projectId(), (request.params as { readonly specId: string }).specId),
    }),
    requireCapability({
      resource: RepositoryCapabilities,
      capability: RepositoryCapabilities.capabilities.View,
      scope: projectScope,
    }),
  ];
  const preHandler = requires('PushBranch');
  const stages = creationStages();

  async function answer<T>(
    request: FastifyRequest,
    reply: FastifyReply,
    action: (
      source: ChangeRequestSource,
      specId: string,
      occupants: readonly string[],
    ) => Promise<T | undefined>,
    capability: 'PushBranch' | 'MergeChangeRequest' = 'PushBranch',
  ): Promise<void> {
    await answerWrite(
      reply,
      engine &&
        source &&
        (async () => {
          const { specId } = request.params as { readonly specId: string };
          const occupants = await authorizeCheckout(request, engine, specId, capability);

          return action(source, specId, occupants);
        }),
    );
  }

  /** Before the host is asked: what is open of the branch now is closed by the closing itself. */
  async function refuseWhileClosing(current: ChangeRequestSource, specId: string): Promise<void> {
    if (await current.isBeingClosed(specId)) {
      throw new CreationRefusedError('CHANGE_REQUEST_BUSY', 'closing');
    }
  }

  typed.get(
    '/api/specs/:specId/change-requests/new',
    {
      preHandler,
      schema: {
        tags: ['Specifications'],
        summary: "Read what a new pull request of a Specification's branch starts with",
        description:
          "The texts the form starts with, for the user to change, and what it has to send. `form` is there only with `create: available` (the states of the list), so not while any pull request of the branch is open, whatever its base is, or while the Specification is being closed. `form.push` says that commits have to be pushed first: `new-branch` when the remote does not have the branch. `title` is the Specification's, or the one of the only Task finished since the last merged pull request, with `feat: ` where most of the last 20 titles on the integration branch have a type. `description` is the repository's template with the titles of the finished Tasks. With a `failure` beside `form` the template could not be read and is missing. A `failure` of the kind `moved` is there when the repository was renamed: the host then takes no new one at the address of the remote. Nothing is sent but reads." +
          PUSH_ACCESS,
        params: BranchUpdateSpecParamsSchema,
        response: { 200: NewChangeRequestSchema, ...WRITE_ERRORS },
      },
    },
    (request, reply) =>
      answer(request, reply, (current, specId) =>
        newChangeRequestOf(current, specId, async () => !(await current.isBeingClosed(specId))),
      ),
  );

  typed.post(
    '/api/specs/:specId/change-requests',
    {
      preHandler,
      schema: {
        tags: ['Specifications'],
        summary: "Create a pull request of a Specification's branch",
        description:
          'Looks for an open pull request of the branch into `base`, pushes the commit `head` when the remote does not have it and `push` allows it, and creates the pull request into `base`. `result`: `created`; `exists`, one is open already and none was created; `not-created` with a `reason`; or `unknown`, the host was asked and did not answer. `pushed` says that commits were sent: they stay on the remote whatever the result is. No step is repeated, and sending the request again is safe after every result: an open pull request is found first, and the host refuses a second one of the branch into `base`. Nothing is sent when the branch, its commit or its integration branch are not the ones of the request, or the host has another commit of the branch (409 `CHANGE_REQUEST_STALE`, after a fetch in the last case, `CHANGE_REQUEST_UNAVAILABLE` with `pull-first` when that brought commits to pull, or 503 `PUSH_FAILED` with `failure` when that fetch fails), when a new one makes no sense now (409 `CHANGE_REQUEST_UNAVAILABLE` with `reason`: `agent-working`, `update-first`, `pull-first`, `nothing-new`, `fork`, or why there is no host), or while another request creates one or the Specification is being closed (409 `CHANGE_REQUEST_BUSY`, for the closing with `reason: closing`). After a push the commit is compared once more: the host may then still name the one from before the push, any other is refused in the same way, with `pushed: true` in the error whatever its `code` is, because what was pushed stays on the remote. A push that `push` does not allow is 409 `PUSH_CONFIRMATION_REQUIRED`; a push that fails has the codes of the push (`PUSH_*`), and nothing was created then; without `pushed: true` the push itself failed, or the fetch before it. It can take several minutes; `operationId` is for reading its stage meanwhile.' +
          PUSH_ACCESS,
        params: BranchUpdateSpecParamsSchema,
        body: CreateChangeRequestRequestSchema,
        response: { 200: CreateChangeRequestResultSchema, ...WRITE_ERRORS },
      },
    },
    (request, reply) =>
      answer(request, reply, (current, specId, occupants) => {
        const { operationId, ...input } = request.body;

        return stages.run({ of: specId.toLowerCase(), operationId, occupants }, async (enter) => {
          await refuseWhileClosing(current, specId);

          return createChangeRequest(current, await readyHost(current), specId, input, enter);
        });
      }),
  );

  typed.get(
    '/api/specs/:specId/change-requests/new/:operationId/stage',
    {
      preHandler,
      schema: {
        tags: ['Specifications'],
        summary: 'Read the stage of the creation of a pull request',
        description:
          'For the progress of a creation while its request is in flight, by the `operationId` of that request: `checking`, `pushing` (only when commits have to be sent; it begins with a fetch, and nothing is sent when that shows that the remote has them by now) or `creating`. `unknown` is no failure: the Runtime runs no creation of the Specification with this id, because the request has not come yet, the creation ended, or the Runtime was restarted. How it ended is in the answer of the request. Read from memory, without a Git process and without the Git host.' +
          PUSH_ACCESS,
        params: ChangeRequestCreationParamsSchema,
        response: {
          200: ChangeRequestCreationProgressSchema,
          400: WRITE_ERRORS[400],
          401: WRITE_ERRORS[401],
          403: WRITE_ERRORS[403],
        },
      },
    },
    async (request, reply) => {
      reply.header('Cache-Control', 'no-store');
      const { specId, operationId } = request.params;
      const running = stages.find(specId.toLowerCase(), operationId);
      for (const occupant of running?.occupants ?? []) {
        // As for the creation itself, without looking up the checkout again.
        request.authz.require({
          resource: SpecCapabilities,
          capability: SpecCapabilities.capabilities.PushBranch,
          scope: specScope(projectId(), occupant),
        });
      }

      return { operationId, stage: running?.stage ?? ('unknown' as const) };
    },
  );

  typed.post(
    '/api/specs/:specId/change-requests/:number/ready',
    {
      preHandler,
      schema: {
        tags: ['Specifications'],
        summary: 'Mark a draft pull request as ready for review',
        description:
          "Ends the draft on the host, which can ask reviewers. `ready` also when it was no draft; `not-changed` with a `reason`; `unknown`: the host did not answer, and sending it again is safe. A number that is not a pull request of the Specification's branch is 404 `CHANGE_REQUEST_NOT_FOUND`; without a host it is 409 `CHANGE_REQUEST_UNAVAILABLE`, and while the Specification is being closed 409 `CHANGE_REQUEST_BUSY` with `reason: closing`." +
          PUSH_ACCESS,
        params: NumberParamsSchema,
        response: { 200: ReadyChangeRequestResultSchema, ...WRITE_ERRORS },
      },
    },
    (request, reply) =>
      answer(request, reply, async (current, specId) => {
        await refuseWhileClosing(current, specId);

        return markReadyOf(current, specId, Number(request.params.number));
      }),
  );

  typed.post(
    '/api/specs/:specId/change-requests/:number/merge',
    {
      preHandler: requires('MergeChangeRequest'),
      schema: {
        tags: ['Specifications'],
        summary: 'Merge a pull request of a Specification',
        description:
          "Merges the commit the user saw, or adds it to the merge queue with `via: queue`. The pull request is read anew first, and nothing is sent when it is not as the request says: `not-merged` with `reason` `new-commits`, `changed` (base branch, methods or queue), `ci-changed` (CI has not passed, and `withoutCi` does not name the way), `blocked` (the host does not allow it), `checking` or `not-open`, each with the `changeRequest` as it is now. A squash commit gets exactly `commitTitle` and `commitBody` of the request, which the read `squash-message` gave, also when the description was changed since; more than 65,000 bytes together is 400 `COMMIT_MESSAGE_TOO_LONG`, because the host would cut it. The host gets the commit too and refuses another one; it is never asked to bypass a rule. The merge is asked for once and then watched for up to two minutes: `merged` only when the host says so (also when it was merged before, with `headCommit` when that was another commit), `queued`, `not-merged` with `refused` when the host refused it for a reason of its own, `other-merge` when it runs one with another commit or method, `not-confirmed` when it is still open after that time, and `unknown` when the host does not answer. After `not-confirmed` or `unknown` the same request is safe to send again: a merge that still runs is found and not repeated. While SpecFlow merges it, or closes the Specification (`reason: closing`), the answer is 409 `CHANGE_REQUEST_BUSY`. After `merged` the project's remote is fetched. No branch is deleted, and the Specification stays open." +
          needs('spec.merge-change-request'),
        params: NumberParamsSchema,
        body: MergeChangeRequestRequestSchema,
        response: { 200: MergeChangeRequestResultSchema, ...WRITE_ERRORS },
      },
    },
    (request, reply) =>
      answer(
        request,
        reply,
        async (current, specId) => {
          assertMessageFits(request.body);
          await refuseWhileClosing(current, specId);

          return mergeOf(current, specId, Number(request.params.number), request.body, (error) => {
            request.log.warn({ err: error }, NOT_FETCHED);
          });
        },
        'MergeChangeRequest',
      ),
  );

  done();
};
