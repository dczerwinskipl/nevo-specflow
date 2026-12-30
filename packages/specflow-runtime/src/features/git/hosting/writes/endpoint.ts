import { setTimeout as delay } from 'node:timers/promises';

import type { TypeBoxTypeProvider } from '@fastify/type-provider-typebox';
import type { Scope } from '@nevo/authorization';
import {
  AuthenticationRequiredErrorResponseSchema,
  AuthorizationForbiddenErrorResponseSchema,
} from '@nevo/specflow-contracts/authorization';
import { RepositoryCapabilities } from '@nevo/specflow-contracts/documents';
import {
  BranchRemoteErrorSchema,
  BranchUpdateSpecParamsSchema,
  ChangeRequestCreationParamsSchema,
  ChangeRequestCreationProgressSchema,
  CreateChangeRequestRequestSchema,
  CreateChangeRequestResultSchema,
  MergeChangeRequestRequestSchema,
  MergeChangeRequestResultSchema,
  NewChangeRequestSchema,
  ReadyChangeRequestResultSchema,
  SQUASH_MESSAGE_MAX_BYTES,
  type MergeChangeRequestRequest,
} from '@nevo/specflow-contracts/specs';
import { NewChangeRequestError, type SpecFlowEngine } from '@nevo/specflow-engine';
import type { FastifyPluginCallback, FastifyReply, FastifyRequest } from 'fastify';
import { Type } from 'typebox';

import { contractRef } from '../../../../server/shared-contracts';
import { requireCapability } from '../../../auth';
import {
  authorizeCheckout,
  branchUpdateRefusal,
  SpecCapabilities,
  specScope,
  type ProjectIdSource,
} from '../../../specs';
import { branchRemoteRefusal } from '../../remote/errors';
import { mergedOf } from '../merged-changes';
import type { HostedBranch, HostingRead } from '../reads';
import type { ChangeRequestHost, ChangeRequestSource } from '../source';
import { squashMessageBytes } from '../squash-text';
import { createChangeRequest, CreationRefusedError, RefusedAfterPushError } from './create';
import { creationStages } from './creation-stages';
import { mergeChangeRequest, MergingError } from './merge';
import { proposedDescription, proposedTitle } from './texts';

export interface ChangeRequestWritesOptions {
  /** Absent (the demo): the writes answer 503. */
  readonly engine?: SpecFlowEngine;
  readonly source?: ChangeRequestSource;
  readonly projectId: ProjectIdSource;
}

const errors = {
  400: contractRef(BranchRemoteErrorSchema),
  401: contractRef(AuthenticationRequiredErrorResponseSchema),
  403: contractRef(AuthorizationForbiddenErrorResponseSchema),
  404: contractRef(BranchRemoteErrorSchema),
  409: contractRef(BranchRemoteErrorSchema),
  422: contractRef(BranchRemoteErrorSchema),
  503: contractRef(BranchRemoteErrorSchema),
} as const;

const NumberParamsSchema = Type.Object({
  ...BranchUpdateSpecParamsSchema.properties,
  /** Parameters are not converted to numbers. */
  number: Type.String({ pattern: '^[1-9][0-9]{0,8}$' }),
});

/** An answer about a merge does not wait longer for the fetch, which goes on. */
const FETCH_WAIT_MS = 10_000;

/** Of a Specification without a branch of its own. */
const unread: HostingRead<HostedBranch> = {};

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
    reply.header('Cache-Control', 'no-store');
    if (!engine || !source) {
      await reply.code(503).send({ code: 'ENGINE_UNAVAILABLE', error: 'ENGINE_UNAVAILABLE' });

      return;
    }

    try {
      const { specId } = request.params as { readonly specId: string };
      const occupants = await authorizeCheckout(request, engine, specId, capability);
      const found = await action(source, specId, occupants);
      await (found === undefined
        ? reply
            .code(404)
            .send({ code: 'CHANGE_REQUEST_NOT_FOUND', error: 'CHANGE_REQUEST_NOT_FOUND' })
        : reply.code(200).send(found));
    } catch (thrown) {
      const isPushed = thrown instanceof RefusedAfterPushError;
      const error: unknown = isPushed ? thrown.cause : thrown;
      const refusal =
        refusalBefore(error) ??
        // The state of the branch is for its own read, which knows what this caller may see.
        branchRemoteRefusal(error, () => undefined) ??
        branchUpdateRefusal(error);
      if (!refusal) {
        throw error;
      }

      await reply
        .code(refusal.status)
        .send({ ...refusal.body, ...(isPushed ? { pushed: true as const } : {}) });
    }
  }

  /** Before the host is asked: what is open of the branch now is closed by the closing itself. */
  async function refuseWhileClosing(current: ChangeRequestSource, specId: string): Promise<void> {
    if (await current.isBeingClosed(specId)) {
      throw new CreationRefusedError('CHANGE_REQUEST_BUSY', 'closing');
    }
  }

  async function readyHost(current: ChangeRequestSource): Promise<ChangeRequestHost> {
    const host = await current.host();
    if (host.status !== 'ready') {
      throw new CreationRefusedError('CHANGE_REQUEST_UNAVAILABLE', host.status);
    }

    return host;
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
        response: { 200: NewChangeRequestSchema, ...errors },
      },
    },
    (request, reply) =>
      answer(request, reply, async (current, specId) => {
        const host = await current.host();
        if (host.status !== 'ready') {
          const { status: reason, provider } = host;

          return {
            status: 'unavailable' as const,
            reason,
            ...(provider ? { provider } : {}),
          };
        }

        const { branch } = await current.branchOf(specId);
        const isClosing = await current.isBeingClosed(specId);
        const [read, template] = await Promise.all([
          branch === undefined ? unread : host.ofBranch(branch),
          host.template(),
        ]);
        const { value, readAt } = read;
        const isPossible =
          !isClosing &&
          value !== undefined &&
          read.failure === undefined &&
          !value.fork &&
          !value.changes.some(({ state }) => state === 'open');
        const isMoved = isPossible && value.moved === true;
        const draft =
          isPossible && !isMoved ? await current.draft(specId, mergedOf(value)) : undefined;
        const failure =
          read.failure ??
          (isMoved ? { kind: 'moved' as const } : draft ? template.failure : undefined);

        return {
          status: 'available' as const,
          provider: host.provider,
          ...(readAt !== undefined ? { readAt } : {}),
          ...(failure !== undefined ? { failure } : {}),
          ...(draft === undefined
            ? {}
            : typeof draft === 'string'
              ? { create: draft }
              : {
                  create: 'available' as const,
                  form: {
                    branch: draft.branch,
                    head: draft.head,
                    base: draft.base,
                    ...(draft.push !== undefined ? { push: draft.push } : {}),
                    title: proposedTitle(draft),
                    description: proposedDescription(template.value, draft),
                  },
                }),
        };
      }),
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
        response: { 200: CreateChangeRequestResultSchema, ...errors },
      },
    },
    (request, reply) =>
      answer(request, reply, (current, specId, occupants) => {
        const { operationId, ...input } = request.body;

        return stages.run({ specId, operationId, occupants }, async (enter) => {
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
          400: errors[400],
          401: errors[401],
          403: errors[403],
        },
      },
    },
    async (request, reply) => {
      reply.header('Cache-Control', 'no-store');
      const { specId, operationId } = request.params;
      const running = stages.find(specId, operationId);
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
        response: { 200: ReadyChangeRequestResultSchema, ...errors },
      },
    },
    (request, reply) =>
      answer(request, reply, async (current, specId) => {
        await refuseWhileClosing(current, specId);
        const host = await readyHost(current);
        const { branch } = await current.branchOf(specId);
        if (branch === undefined) {
          return undefined;
        }

        const sent = await host.markReady(Number(request.params.number), branch);
        if (!sent.ok) {
          return {
            result: 'not-changed' as const,
            reason: 'host-failure' as const,
            failure: sent.failure,
          };
        }

        switch (sent.value?.outcome) {
          case undefined:
            return undefined;
          case 'refused':
            return { result: 'not-changed' as const, reason: sent.value.reason };
          case 'unknown':
            return { result: 'unknown' as const };
          case 'done':
            return { result: 'ready' as const };
        }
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
        response: { 200: MergeChangeRequestResultSchema, ...errors },
      },
    },
    (request, reply) =>
      answer(
        request,
        reply,
        async (current, specId) => {
          if (isTooLong(request.body)) {
            throw new MessageTooLongError();
          }

          await refuseWhileClosing(current, specId);
          const host = await readyHost(current);
          const { branch } = await current.branchOf(specId);
          if (branch === undefined) {
            return undefined;
          }

          const result = await mergeChangeRequest(
            host,
            branch,
            Number(request.params.number),
            request.body,
          );
          // It can have ended long after it was sent, and others have read it meanwhile.
          host.expire();
          if (result?.result === 'merged') {
            // The merge is done, whatever comes of this: a failure is shown with the remote.
            await Promise.race([
              current.fetch().catch((error: unknown) => {
                request.log.warn({ err: error }, 'The remote was not fetched after a merge.');
              }),
              delay(FETCH_WAIT_MS, undefined, { ref: false }),
            ]);
          }

          return result;
        },
        'MergeChangeRequest',
      ),
  );

  done();
};

/** The host would cut it, so the commit would not have what the user saw. */
class MessageTooLongError extends Error {}

const isTooLong = (input: MergeChangeRequestRequest) =>
  'commitBody' in input &&
  squashMessageBytes(input.commitTitle, input.commitBody) > SQUASH_MESSAGE_MAX_BYTES;

function refusalBefore(error: unknown) {
  if (error instanceof MessageTooLongError) {
    return {
      status: 400,
      body: { error: 'COMMIT_MESSAGE_TOO_LONG', code: 'COMMIT_MESSAGE_TOO_LONG' },
    };
  }

  if (error instanceof MergingError) {
    return { status: 409, body: { error: 'CHANGE_REQUEST_BUSY', code: 'CHANGE_REQUEST_BUSY' } };
  }

  if (!(error instanceof CreationRefusedError || error instanceof NewChangeRequestError)) {
    return undefined;
  }

  const { code, reason } = error;

  return { status: 409, body: { error: code, code, ...(reason !== undefined ? { reason } : {}) } };
}
