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
  CreateChangeRequestRequestSchema,
  CreateChangeRequestResultSchema,
  NewChangeRequestSchema,
  ReadyChangeRequestResultSchema,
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
import { createChangeRequest, CreationRefusedError } from './create';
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

/** Of a Specification without a branch of its own. */
const unread: HostingRead<HostedBranch> = {};

const ACCESS =
  ' Needs `spec.push-branch` on every Specification of the checkout, and `repository.view` at the project scope `{projectId}`.';

/**
 * What SpecFlow writes to the Git host for the user (ADR 0048): a new change request with the push it
 * needs, and the end of a draft. It has the rights of a push, so agents have no way to it. Each result
 * of the host is a part of a 200; a refusal means that nothing was sent to it.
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

  const preHandler = [
    requireCapability({
      resource: SpecCapabilities,
      capability: SpecCapabilities.capabilities.PushBranch,
      scope: (request) =>
        specScope(projectId(), (request.params as { readonly specId: string }).specId),
    }),
    requireCapability({
      resource: RepositoryCapabilities,
      capability: RepositoryCapabilities.capabilities.View,
      scope: projectScope,
    }),
  ];

  async function answer<T>(
    request: FastifyRequest,
    reply: FastifyReply,
    action: (source: ChangeRequestSource, specId: string) => Promise<T | undefined>,
  ): Promise<void> {
    reply.header('Cache-Control', 'no-store');
    if (!engine || !source) {
      await reply.code(503).send({ code: 'ENGINE_UNAVAILABLE', error: 'ENGINE_UNAVAILABLE' });

      return;
    }

    try {
      const { specId } = request.params as { readonly specId: string };
      await authorizeCheckout(request, engine, specId, 'PushBranch');
      const found = await action(source, specId);
      await (found === undefined
        ? reply
            .code(404)
            .send({ code: 'CHANGE_REQUEST_NOT_FOUND', error: 'CHANGE_REQUEST_NOT_FOUND' })
        : reply.code(200).send(found));
    } catch (error) {
      const refusal =
        creationRefusal(error) ??
        // The state of the branch is for its own read, which knows what this caller may see.
        branchRemoteRefusal(error, () => undefined) ??
        branchUpdateRefusal(error);
      if (!refusal) {
        throw error;
      }

      await reply.code(refusal.status).send(refusal.body);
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
          "The texts the form starts with, for the user to change, and what it has to send. `form` is there only with `create: available` (the states of the list). `form.push` says that commits have to be pushed first: `new-branch` when the remote does not have the branch. `title` is the Specification's, or the one of the only Task finished since the last merged pull request, with `feat: ` where most of the last 20 titles on the integration branch have a type. `description` is the repository's template with the titles of the finished Tasks. With a `failure` beside `form` the template could not be read and is missing. Nothing is sent but reads." +
          ACCESS,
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
        const [read, template] = await Promise.all([
          branch === undefined ? unread : host.ofBranch(branch),
          host.template(),
        ]);
        const { value, readAt } = read;
        const isPossible =
          value !== undefined &&
          read.failure === undefined &&
          !value.fork &&
          !value.changes.some(({ state }) => state === 'open');
        const draft = isPossible ? await current.draft(specId, mergedOf(value)) : undefined;
        const failure = read.failure ?? (draft ? template.failure : undefined);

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
          'Looks for an open pull request of the branch, pushes the commit `head` when the remote does not have it and `push` allows it, and creates the pull request into `base`. `result`: `created`; `exists`, one is open already and none was created; `not-created` with a `reason`; or `unknown`, the host was asked and did not answer. `pushed` says that commits were sent: they stay on the remote whatever the result is. No step is repeated, and sending the request again is safe after every result: an open pull request is found first, and the host refuses a second one of the branch. Nothing is sent when the branch, its commit or its integration branch are not the ones of the request (409 `CHANGE_REQUEST_STALE`), when a new one makes no sense now (409 `CHANGE_REQUEST_UNAVAILABLE` with `reason`: `agent-working`, `update-first`, `nothing-new`, `fork`, or why there is no host), or while another request creates one (409 `CHANGE_REQUEST_BUSY`). A push that `push` does not allow is 409 `PUSH_CONFIRMATION_REQUIRED`; a push that fails has the codes of the push (`PUSH_*`), and nothing was created then. It can take several minutes.' +
          ACCESS,
        params: BranchUpdateSpecParamsSchema,
        body: CreateChangeRequestRequestSchema,
        response: { 200: CreateChangeRequestResultSchema, ...errors },
      },
    },
    (request, reply) =>
      answer(request, reply, async (current, specId) =>
        createChangeRequest(current, await readyHost(current), specId, request.body),
      ),
  );

  typed.post(
    '/api/specs/:specId/change-requests/:number/ready',
    {
      preHandler,
      schema: {
        tags: ['Specifications'],
        summary: 'Mark a draft pull request as ready for review',
        description:
          "Ends the draft on the host, which can ask reviewers. `ready` also when it was no draft; `not-changed` with a `reason`; `unknown`: the host did not answer, and sending it again is safe. A number that is not a pull request of the Specification's branch is 404 `CHANGE_REQUEST_NOT_FOUND`; without a host it is 409 `CHANGE_REQUEST_UNAVAILABLE`." +
          ACCESS,
        params: NumberParamsSchema,
        response: { 200: ReadyChangeRequestResultSchema, ...errors },
      },
    },
    (request, reply) =>
      answer(request, reply, async (current, specId) => {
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

  done();
};

function creationRefusal(error: unknown) {
  if (!(error instanceof CreationRefusedError || error instanceof NewChangeRequestError)) {
    return undefined;
  }

  const { code, reason } = error;

  return { status: 409, body: { error: code, code, ...(reason !== undefined ? { reason } : {}) } };
}
