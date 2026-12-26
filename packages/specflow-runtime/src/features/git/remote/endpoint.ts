import type { TypeBoxTypeProvider } from '@fastify/type-provider-typebox';
import type { Scope } from '@nevo/authorization';
import {
  AuthenticationRequiredErrorResponseSchema,
  AuthorizationForbiddenErrorResponseSchema,
} from '@nevo/specflow-contracts/authorization';
import { RepositoryCapabilities } from '@nevo/specflow-contracts/documents';
import {
  BranchRemoteStateSchema,
  BranchUpdateErrorSchema,
  BranchUpdateSpecParamsSchema,
  RepositoryFetchRequestSchema,
  RepositoryRemoteStateSchema,
} from '@nevo/specflow-contracts/specs';
import {
  fetchProjectRemote,
  readBranchRemoteState,
  type BranchRemoteState,
  type SpecFlowEngine,
} from '@nevo/specflow-engine';
import type { FastifyPluginCallback, FastifyReply, FastifyRequest } from 'fastify';

import { contractRef } from '../../../server/shared-contracts';
import { requireCapability } from '../../auth';
import {
  branchUpdateRefusal,
  SpecCapabilities,
  specScope,
  type ProjectIdSource,
} from '../../specs';

export interface RemoteEndpointOptions {
  readonly engine?: SpecFlowEngine;
  readonly projectId: ProjectIdSource;
}

const errors = {
  400: contractRef(BranchUpdateErrorSchema),
  401: contractRef(AuthenticationRequiredErrorResponseSchema),
  403: contractRef(AuthorizationForbiddenErrorResponseSchema),
  409: contractRef(BranchUpdateErrorSchema),
  422: contractRef(BranchUpdateErrorSchema),
  503: contractRef(BranchUpdateErrorSchema),
} as const;

type RemoteState = Exclude<BranchRemoteState, { readonly remote: null }>;

/** What Git printed can name paths of the workstation: only who may fetch reads it. */
function withoutFailureDetail(state: RemoteState) {
  const { fetch } = state;

  return fetch?.failure === undefined
    ? state
    : { ...state, fetch: { ...fetch, failure: { kind: fetch.failure.kind } } };
}

/**
 * The project's Git remote (ADR 0044): how a Specification's branch stands against it as of the last
 * fetch, and the fetch itself. A refusal has the vocabulary of the branch update; a fetch that
 * failed is a part of the answer.
 */
export const remoteEndpoint: FastifyPluginCallback<RemoteEndpointOptions> = (
  app,
  { engine, projectId },
  done,
) => {
  const typed = app.withTypeProvider<TypeBoxTypeProvider>();

  /** Whether the caller holds a repository capability at the project, never a narrower scope. */
  const can = (request: FastifyRequest, action: 'View' | 'Fetch'): boolean => {
    const project = projectId();

    return (
      project !== undefined &&
      request.authz.can({
        resource: RepositoryCapabilities,
        capability: RepositoryCapabilities.capabilities[action],
        scope: { projectId: project },
      })
    );
  };

  async function answer<T>(
    reply: FastifyReply,
    action: (engine: SpecFlowEngine) => Promise<T>,
  ): Promise<void> {
    reply.header('Cache-Control', 'no-store');
    if (!engine) {
      await reply.code(503).send({ code: 'ENGINE_UNAVAILABLE', error: 'ENGINE_UNAVAILABLE' });

      return;
    }

    try {
      await reply.code(200).send(await action(engine));
    } catch (error) {
      const refusal = branchUpdateRefusal(error);
      if (!refusal) {
        throw error;
      }

      await reply.code(refusal.status).send(refusal.body);
    }
  }

  typed.get(
    '/api/specs/:specId/branch/remote',
    {
      preHandler: requireCapability({
        resource: SpecCapabilities,
        capability: SpecCapabilities.capabilities.View,
        scope: (request) => specScope(projectId(), (request.params as { specId: string }).specId),
      }),
      schema: {
        tags: ['Specifications'],
        summary: "Read a Specification's branch against the project's Git remote",
        description:
          "The project's remote (the one the integration branch tracks, else `origin`, else the only one; `remote: null` without one) with its last fetch (what Git printed about a failed one only with `repository.fetch`), the local integration branch against the remote's, and the checkout's branch against the branch of the same name on the remote: `unpublished`, `in-sync`, `to-push`, `to-pull` or `diverged`, with the counts of both sides. The commits of each side (at most 20) are listed only for a caller with `repository.view` at the project scope `{projectId}`. A pure read of the refs as of the last fetch: it uses no network. Git off is 422 `BRANCH_UPDATE_GIT_OFF`; a Specification without an available checkout is 422 `BRANCH_UPDATE_UNAVAILABLE`.",
        params: BranchUpdateSpecParamsSchema,
        response: { 200: BranchRemoteStateSchema, ...errors },
      },
    },
    (request, reply) =>
      answer(reply, async (current) => {
        const state = await readBranchRemoteState(current, request.params.specId, {
          commits: can(request, 'View'),
        });

        if (state.remote === null) {
          return state;
        }

        const fetch = can(request, 'Fetch');

        return { ...(fetch ? state : withoutFailureDetail(state)), can: { fetch } };
      }),
  );

  typed.post(
    '/api/repository/fetch',
    {
      preHandler: requireCapability({
        resource: RepositoryCapabilities,
        capability: RepositoryCapabilities.capabilities.Fetch,
        scope: (): Scope => {
          const project = projectId();

          return project === undefined ? {} : { projectId: project };
        },
      }),
      schema: {
        tags: ['Specifications'],
        summary: "Fetch from the project's Git remote",
        description:
          "Brings the remote-tracking branches of the project's remote up to date and removes the ones the remote no longer has. Changes no local branch, tag or file, and never asks for credentials. Needs `repository.fetch` at the project scope `{projectId}`. With `ifOlderThanSeconds` a more recent attempt answers without a new one; a fetch that is already running is shared. A fetch that failed is 200 with `fetch.failure` (`unreachable`, `auth`, `timeout` or `other`, with what Git printed) and `fetch.at`, the time of the last one that succeeded. It can take up to a minute. Git off is 422 `BRANCH_UPDATE_GIT_OFF`.",
        body: RepositoryFetchRequestSchema,
        response: { 200: RepositoryRemoteStateSchema, ...errors },
      },
    },
    (request, reply) => answer(reply, (current) => fetchProjectRemote(current, request.body)),
  );

  done();
};
