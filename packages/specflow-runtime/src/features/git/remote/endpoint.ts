import type { TypeBoxTypeProvider } from '@fastify/type-provider-typebox';
import type { Scope } from '@nevo/authorization';
import {
  AuthenticationRequiredErrorResponseSchema,
  AuthorizationForbiddenErrorResponseSchema,
} from '@nevo/specflow-contracts/authorization';
import { RepositoryCapabilities } from '@nevo/specflow-contracts/documents';
import {
  BranchPullRequestSchema,
  BranchPullResultSchema,
  BranchPushRequestSchema,
  BranchPushResultSchema,
  BranchRemoteErrorSchema,
  BranchRemoteStateSchema,
  BranchUpdateSpecParamsSchema,
  IntegrationPullRequestSchema,
  IntegrationPullResultSchema,
  RepositoryFetchRequestSchema,
  RepositoryRemoteStateSchema,
} from '@nevo/specflow-contracts/specs';
import {
  pullBranch,
  pullIntegrationBranch,
  type BranchRemoteState,
  type RepositoryRemoteState,
  type SpecFlowEngine,
} from '@nevo/specflow-engine';
import type { FastifyPluginCallback, FastifyReply, FastifyRequest } from 'fastify';

import { contractRef } from '../../../server/shared-contracts';
import { requireCapability } from '../../auth';
import {
  authorizeCheckout,
  branchUpdateRefusal,
  ProjectGitCapabilities,
  SpecCapabilities,
  specScope,
  type ProjectIdSource,
} from '../../specs';
import { createMergedChanges } from '../hosting/merged-changes';
import type { ChangeRequestSource } from '../hosting/source';
import { branchRemoteRefusal } from './errors';
import { engineRemoteReads, type RemoteReads } from './reads';

export interface RemoteEndpointOptions {
  readonly engine?: SpecFlowEngine;
  /** Pushes, and knows the merged change requests. There with every Engine. */
  readonly source?: ChangeRequestSource;
  /** Explicit reads (the demo). Win over the Engine's. */
  readonly reads?: RemoteReads;
  readonly projectId: ProjectIdSource;
}

const errors = {
  400: contractRef(BranchRemoteErrorSchema),
  401: contractRef(AuthenticationRequiredErrorResponseSchema),
  403: contractRef(AuthorizationForbiddenErrorResponseSchema),
  409: contractRef(BranchRemoteErrorSchema),
  422: contractRef(BranchRemoteErrorSchema),
  503: contractRef(BranchRemoteErrorSchema),
} as const;

/** Also for an id of no Specification. */
const specErrors = { ...errors, 404: contractRef(BranchRemoteErrorSchema) } as const;

/** What Git printed can name paths of the workstation: only who may fetch reads it. */
function withoutFailureDetail<T extends RepositoryRemoteState>(state: T) {
  return state.remote === null || state.fetch?.failure === undefined
    ? state
    : { ...state, fetch: { ...state.fetch, failure: { kind: state.fetch.failure.kind } } };
}

const specIdOf = (request: FastifyRequest) => (request.params as { specId: string }).specId;

/**
 * The project's Git remote (ADR 0044): how a Specification's branch stands against it as of the last
 * fetch, the fetch itself, push and pull. A refusal has a code of its own (`PUSH_*`, `PULL_*`) or one
 * of the branch update; a fetch that failed is a part of the answer.
 */
export const remoteEndpoint: FastifyPluginCallback<RemoteEndpointOptions> = (
  app,
  { engine, source, projectId, ...options },
  done,
) => {
  const typed = app.withTypeProvider<TypeBoxTypeProvider>();
  const mergedChanges = source && createMergedChanges(source);

  /** Only what the answer shows depends on it, so the host is waited for only after a change there. */
  const mergedOf = async (specId: string) => (await mergedChanges?.last(specId)) ?? [];
  const reads = options.reads ?? (engine && source && engineRemoteReads(engine, mergedOf));

  const projectScope = (): Scope => {
    const project = projectId();

    return project === undefined ? {} : { projectId: project };
  };

  /** Whether the caller holds a repository capability at the project, never a narrower scope. */
  const can = (request: FastifyRequest, action: 'View' | 'Fetch'): boolean =>
    projectId() !== undefined &&
    request.authz.can({
      resource: RepositoryCapabilities,
      capability: RepositoryCapabilities.capabilities[action],
      scope: projectScope(),
    });

  const canSpec = (request: FastifyRequest, action: 'PushBranch' | 'UpdateBranch'): boolean =>
    request.authz.can({
      resource: SpecCapabilities,
      capability: SpecCapabilities.capabilities[action],
      scope: specScope(projectId(), specIdOf(request)),
    });

  const requireSpec = (action: 'View' | 'PushBranch' | 'UpdateBranch') =>
    requireCapability({
      resource: SpecCapabilities,
      capability: SpecCapabilities.capabilities[action],
      scope: (request) => specScope(projectId(), specIdOf(request)),
    });

  /** A branch's state with what this caller may do, and without what they may not read. */
  const present = (request: FastifyRequest, state: BranchRemoteState) => {
    if (state.remote === null) {
      return state;
    }

    const fetch = can(request, 'Fetch');

    return {
      ...(fetch ? state : withoutFailureDetail(state)),
      can: {
        fetch,
        push: canSpec(request, 'PushBranch'),
        pull: canSpec(request, 'UpdateBranch'),
        pullIntegration:
          state.integration?.pinned !== true &&
          projectId() !== undefined &&
          request.authz.can({
            resource: ProjectGitCapabilities,
            capability: ProjectGitCapabilities.capabilities.Integrate,
            scope: projectScope(),
          }),
      },
    };
  };

  /** With the Engine, for what changes a branch. */
  const answer = <T>(
    request: FastifyRequest,
    reply: FastifyReply,
    action: (engine: SpecFlowEngine, source: ChangeRequestSource) => Promise<T>,
  ) => answerWith(request, reply, engine && source && (() => action(engine, source)));

  async function answerWith<T>(
    request: FastifyRequest,
    reply: FastifyReply,
    action: (() => Promise<T>) | undefined,
  ): Promise<void> {
    reply.header('Cache-Control', 'no-store');
    if (!action) {
      await reply.code(503).send({ code: 'ENGINE_UNAVAILABLE', error: 'ENGINE_UNAVAILABLE' });

      return;
    }

    try {
      await reply.code(200).send(await action());
    } catch (error) {
      const refusal =
        branchRemoteRefusal(error, (state) => present(request, state)) ??
        branchUpdateRefusal(error);
      if (!refusal) {
        throw error;
      }

      await reply.code(refusal.status).send(refusal.body);
    }
  }

  typed.get(
    '/api/specs/:specId/branch/remote',
    {
      preHandler: requireSpec('View'),
      schema: {
        tags: ['Specifications'],
        summary: "Read a Specification's branch against the project's Git remote",
        description:
          "The project's remote (the one the integration branch tracks, else `origin`, else the only one; `remote: null` without one) with its last fetch (what Git printed about a failed one only with `repository.fetch`), the Specification's integration branch against the remote's (`pinned` when it is not the project's: no pull moves it), and the checkout's branch against the branch of the same name on the remote: `unpublished`, `in-sync`, `to-push`, `to-pull` or `diverged`, with the commits each side has that the other does not (`ahead`, `incoming`), the ones that no branch of the remote and no merged pull request has (`outgoing`, what a push sends), the ones that neither that branch nor the remote's integration branch has (`missing`, what an open pull request leaves out), what blocks a push (`blockers`), a push that is running (`activity`) and what the caller may do (`can`). The commits of each side (at most 20) are listed only for a caller with `repository.view` at the project scope `{projectId}`. The refs are read as of the last fetch. Which pull requests were merged comes from the Git host as in `/api/specs/{specId}/change-requests`, as it was read last and read anew for the next request; only the first read after a start, after a push or another write to the host, or after a fetch that moved the integration branch waits for it, at most 3 seconds. Without an answer their commits count as outgoing. Git off is 422 `BRANCH_UPDATE_GIT_OFF`; a Specification without an available checkout is 422 `BRANCH_UPDATE_UNAVAILABLE`.",
        params: BranchUpdateSpecParamsSchema,
        response: { 200: BranchRemoteStateSchema, ...specErrors },
      },
    },
    (request, reply) =>
      answerWith(
        request,
        reply,
        reads &&
          (async () =>
            present(
              request,
              await reads.state(request.params.specId, { commits: can(request, 'View') }),
            )),
      ),
  );

  typed.post(
    '/api/repository/fetch',
    {
      preHandler: requireCapability({
        resource: RepositoryCapabilities,
        capability: RepositoryCapabilities.capabilities.Fetch,
        scope: projectScope,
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
    (request, reply) => answerWith(request, reply, reads && (() => reads.fetch(request.body))),
  );

  typed.post(
    '/api/specs/:specId/branch/push',
    {
      preHandler: requireSpec('PushBranch'),
      schema: {
        tags: ['Specifications'],
        summary: "Push a Specification's branch to the project's Git remote",
        description:
          "Fetches, then sends the branch's commit `head` to the branch of the same name on the remote, never with force, and fetches again to report what the remote has. Needs `spec.push-branch` on every Specification of the checkout. A branch the remote does not have yet needs `publish: true` (`PUSH_CONFIRMATION_REQUIRED`). Nothing is sent when the branch is the integration branch or protected, or an agent, a Close or a branch update holds the checkout (`PUSH_BLOCKED` with `blockers`), when the checkout is no longer on `branch` at `head` (`PUSH_STALE`), when the remote has commits the branch does not (`PUSH_REJECTED`), or when the remote cannot be fetched (503 `PUSH_FAILED` with `failure`). `PUSH_REFUSED`: the repository's `pre-push` hook or the remote refused it (`refusedBy`, `detail`). It can take several minutes; the state read says `activity: pushing` meanwhile, and a second push is `PUSH_BUSY`. After a lost connection read the state: the remote says whether the push arrived, and repeating it is safe.",
        params: BranchUpdateSpecParamsSchema,
        body: BranchPushRequestSchema,
        response: { 200: BranchPushResultSchema, ...specErrors },
      },
    },
    (request, reply) =>
      answer(request, reply, async (current, branches) => {
        const { specId } = request.params;
        await authorizeCheckout(request, current, specId, 'PushBranch');
        const result = await branches.push({
          specId,
          ...request.body,
          merged: await mergedOf(specId),
        });

        return { ...result, state: present(request, result.state) };
      }),
  );

  typed.post(
    '/api/specs/:specId/branch/pull',
    {
      preHandler: requireSpec('UpdateBranch'),
      schema: {
        tags: ['Specifications'],
        summary: "Fast-forward a Specification's branch to the project's Git remote",
        description:
          'Fetches, then moves the branch and its checkout forward to the branch of the same name on the remote. It never merges: with commits of its own, uncommitted files, or an agent or another operation in the checkout the branch stays as it is, and `result.reason` says why. When the fetch fails (`state.fetch.failure`) the last fetched state is used. Needs `spec.update-branch` on every Specification of the checkout. A checkout that is no longer on `branch` at `head` is `PULL_STALE`.',
        params: BranchUpdateSpecParamsSchema,
        body: BranchPullRequestSchema,
        response: { 200: BranchPullResultSchema, ...specErrors },
      },
    },
    (request, reply) =>
      answer(request, reply, async (current) => {
        const { specId } = request.params;
        await authorizeCheckout(request, current, specId, 'UpdateBranch');
        const { result, state } = await pullBranch(current, {
          specId,
          ...request.body,
          merged: await mergedOf(specId),
        });

        return { result, state: present(request, state) };
      }),
  );

  typed.post(
    '/api/repository/integration-branch/pull',
    {
      preHandler: requireCapability({
        resource: ProjectGitCapabilities,
        capability: ProjectGitCapabilities.capabilities.Integrate,
        scope: projectScope,
      }),
      schema: {
        tags: ['Specifications'],
        summary: "Fast-forward the project's local integration branch to its Git remote",
        description:
          "Fetches, then moves the local integration branch forward to the remote's, with the files of the checkout that has it, or the branch alone when none does. It never merges: `result.reason` says why the branch stays as it is. When the fetch fails (`state.fetch.failure`) the last fetched state is used. Needs `project-git.integrate` at the project scope `{projectId}`. `branch` names the integration branch the caller saw: when the project has another one now, nothing moves (`PULL_STALE`). A project without an integration branch is 422 `BRANCH_UPDATE_UNAVAILABLE`.",
        body: IntegrationPullRequestSchema,
        response: { 200: IntegrationPullResultSchema, ...errors },
      },
    },
    (request, reply) =>
      answer(request, reply, async (current) => {
        const { branch, result, state } = await pullIntegrationBranch(current, request.body);

        return {
          branch,
          result,
          state: can(request, 'Fetch') ? state : withoutFailureDetail(state),
        };
      }),
  );

  done();
};
