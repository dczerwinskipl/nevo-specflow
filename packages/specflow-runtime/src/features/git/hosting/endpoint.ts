import type { TypeBoxTypeProvider } from '@fastify/type-provider-typebox';
import type { Scope } from '@nevo/authorization';
import {
  AuthenticationRequiredErrorResponseSchema,
  AuthorizationForbiddenErrorResponseSchema,
} from '@nevo/specflow-contracts/authorization';
import { RepositoryCapabilities } from '@nevo/specflow-contracts/documents';
import {
  BranchUpdateSpecParamsSchema,
  ChangeRequestDetailsSchema,
  ChangeRequestErrorSchema,
  ChangeRequestOverviewSchema,
  SpecChangeRequestsSchema,
  type ChangeRequest,
  type ChangeRequestCheck,
} from '@nevo/specflow-contracts/specs';
import {
  listChangeRequestBranches,
  readChangeRequestBranch,
  readProjectHosting,
  type SpecFlowEngine,
} from '@nevo/specflow-engine';
import type { FastifyPluginCallback, FastifyReply, FastifyRequest } from 'fastify';
import { Type } from 'typebox';

import type { RuntimeEnvironment } from '../../../config/local-environment';
import { contractRef } from '../../../server/shared-contracts';
import { requireCapability } from '../../auth';
import {
  branchUpdateRefusal,
  SpecCapabilities,
  specScope,
  type ProjectIdSource,
} from '../../specs';
import type { HostedChangeRequest, HostedCheck } from './port';
import { createHostingReads, type HostingRead, type HostingTarget } from './reads';
import { chooseHosting } from './registry';
import { findSkipHint } from './skip-hint';

export interface HostingEndpointOptions {
  readonly engine?: SpecFlowEngine;
  readonly projectId: ProjectIdSource;
  readonly environment?: RuntimeEnvironment;
}

const errors = {
  400: contractRef(ChangeRequestErrorSchema),
  401: contractRef(AuthenticationRequiredErrorResponseSchema),
  403: contractRef(AuthorizationForbiddenErrorResponseSchema),
  409: contractRef(ChangeRequestErrorSchema),
  422: contractRef(ChangeRequestErrorSchema),
  503: contractRef(ChangeRequestErrorSchema),
} as const;

const DetailsParamsSchema = Type.Object({
  ...BranchUpdateSpecParamsSchema.properties,
  /** Parameters are not converted to numbers. */
  number: Type.String({ pattern: '^[1-9][0-9]{0,8}$' }),
});

/** What the caller gets of a change request, without what only SpecFlow uses. */
function shownChange({
  branch: _branch,
  headCommit: _head,
  baseCommit: _base,
  ...change
}: HostedChangeRequest): ChangeRequest {
  return change;
}

function shownCheck({ definition: _definition, ...check }: HostedCheck): ChangeRequestCheck {
  return check;
}

/**
 * The change requests of a Specification's branch and their checks, read from the project's Git host
 * (ADR 0046). Read only. Whatever the host answers is a part of a 200: without one, or without a
 * sign-in, SpecFlow works as before.
 */
export const hostingEndpoint: FastifyPluginCallback<HostingEndpointOptions> = (
  app,
  { engine, projectId, environment },
  done,
) => {
  const typed = app.withTypeProvider<TypeBoxTypeProvider>();
  const reads = createHostingReads(environment ? { environment } : {});

  const projectScope = (): Scope => {
    const project = projectId();

    return project === undefined ? {} : { projectId: project };
  };

  // What the host holds is the repository's, like the changes of a commit.
  const viewRepository = requireCapability({
    resource: RepositoryCapabilities,
    capability: RepositoryCapabilities.capabilities.View,
    scope: projectScope,
  });
  const viewSpec = requireCapability({
    resource: SpecCapabilities,
    capability: SpecCapabilities.capabilities.View,
    scope: (request) =>
      specScope(projectId(), (request.params as { readonly specId: string }).specId),
  });

  /** The host to read, or the answer that there is none; nothing is sent for the latter. */
  async function targetOf(current: SpecFlowEngine) {
    const hosting = await readProjectHosting(current);
    const choice = chooseHosting(hosting);
    if (choice.status !== 'ready') {
      const { status: reason, provider } = choice;

      return {
        answer: { status: 'unavailable', reason, ...(provider ? { provider } : {}) },
      } as const;
    }

    const { provider, repository } = choice;

    return { target: { provider, repository, settings: hosting.settings } } as const;
  }

  const available = ({ provider }: HostingTarget, { readAt, failure }: HostingRead<unknown>) => ({
    status: 'available' as const,
    provider: provider.identity,
    ...(readAt !== undefined ? { readAt } : {}),
    ...(failure !== undefined ? { failure } : {}),
  });

  async function answer<T>(
    reply: FastifyReply,
    action: (engine: SpecFlowEngine) => Promise<T | undefined>,
  ): Promise<void> {
    reply.header('Cache-Control', 'no-store');
    if (!engine) {
      await reply.code(503).send({ code: 'ENGINE_UNAVAILABLE', error: 'ENGINE_UNAVAILABLE' });

      return;
    }

    try {
      const found = await action(engine);
      await (found === undefined
        ? reply
            .code(404)
            .send({ code: 'CHANGE_REQUEST_NOT_FOUND', error: 'CHANGE_REQUEST_NOT_FOUND' })
        : reply.code(200).send(found));
    } catch (error) {
      const refusal = branchUpdateRefusal(error);
      if (!refusal) {
        throw error;
      }

      await reply.code(refusal.status).send(refusal.body);
    }
  }

  typed.get(
    '/api/specs/:specId/change-requests',
    {
      preHandler: [viewSpec, viewRepository],
      schema: {
        tags: ['Specifications'],
        summary: "Read the pull requests of a Specification's branch",
        description:
          "The pull requests from the branch of the Specification's checkout, newest first (at most 20, none from forks), read from the Git host of the project's remote. `status: unavailable` with a `reason` when there is no supported host; nothing is sent then. `ci` is the result of the checks that count: the required ones, or all of them in a repository that requires none. A host that cannot be read is 200 with `failure` and what was read before, as of `readAt`. An answer is repeated for 15 seconds. Needs `spec.view`, and `repository.view` at the project scope `{projectId}`. A Specification without an available checkout is 422 `BRANCH_UPDATE_UNAVAILABLE`.",
        params: BranchUpdateSpecParamsSchema,
        response: { 200: SpecChangeRequestsSchema, ...errors },
      },
    },
    (request, reply) =>
      answer(reply, async (current) => {
        const { answer: none, target } = await targetOf(current);
        if (target === undefined) {
          return none;
        }

        const { branch, integration } = await readChangeRequestBranch(
          current,
          request.params.specId,
        );
        const read = branch === undefined ? {} : await reads.ofBranch(target, branch);

        return {
          ...available(target, read),
          changeRequests: (read.value ?? []).map(shownChange),
          ...(integration !== undefined ? { integration } : {}),
        };
      }),
  );

  typed.get(
    '/api/specs/:specId/change-requests/:number',
    {
      preHandler: [viewSpec, viewRepository],
      schema: {
        tags: ['Specifications'],
        summary: 'Read a pull request of a Specification with its checks',
        description:
          "One pull request of the Specification's branch with the checks of its newest commit: name, group, whether the base branch requires it, state, times and the link to its log. A failed check has the host's error messages (`notes`) when they say more than an exit code. A required check that has not reported is `expected`. `skipHint` names a workflow that ran for minutes although only `specs/` changed. Texts were written outside SpecFlow and are shortened. A number that is not a pull request of this branch is 404 `CHANGE_REQUEST_NOT_FOUND`. Failures, access and the other refusals are the ones of the list.",
        params: DetailsParamsSchema,
        response: {
          200: ChangeRequestDetailsSchema,
          404: contractRef(ChangeRequestErrorSchema),
          ...errors,
        },
      },
    },
    (request, reply) =>
      answer(reply, async (current) => {
        const { answer: none, target } = await targetOf(current);
        if (target === undefined) {
          return none;
        }

        const { specId, number } = request.params;
        const { root, branch } = await readChangeRequestBranch(current, specId);
        if (branch === undefined) {
          return undefined;
        }

        const read = await reads.details(target, Number(number));
        const { value, readAt } = read;
        if (readAt === undefined) {
          return available(target, read);
        }

        if (value?.change.branch !== branch) {
          return undefined;
        }

        const skipHint = await findSkipHint(root, value, Date.parse(readAt));

        return {
          ...available(target, read),
          changeRequest: shownChange(value.change),
          ...(value.checks !== undefined ? { checks: value.checks.map(shownCheck) } : {}),
          ...(skipHint !== undefined ? { skipHint } : {}),
        };
      }),
  );

  typed.get(
    '/api/change-requests',
    {
      preHandler: viewRepository,
      schema: {
        tags: ['Specifications'],
        summary: 'Read the newest pull request of every active Specification',
        description:
          'The newest pull request of each active Specification whose `spec.view` the caller has and whose branch has one, with the result of its checks. All branches are read with one request to the host, and an answer is repeated for a minute. `status`, `readAt` and `failure` are the ones of a Specification. Needs `repository.view` at the project scope `{projectId}`.',
        response: { 200: ChangeRequestOverviewSchema, ...errors },
      },
    },
    (request, reply) =>
      answer(reply, async (current) => {
        const { answer: none, target } = await targetOf(current);
        if (target === undefined) {
          return none;
        }

        const branches = await listChangeRequestBranches(current, (specId) =>
          canView(request, specId),
        );
        const read =
          branches.size === 0
            ? {}
            : await reads.newest(
                target,
                [...branches.values()].map(({ branch }) => branch),
              );

        return {
          ...available(target, read),
          specifications: [...branches].flatMap(([specId, { branch, integration }]) => {
            const change = read.value?.get(branch);

            return change === undefined
              ? []
              : [
                  {
                    specId,
                    changeRequest: shownChange(change),
                    ...(integration !== undefined ? { integration } : {}),
                  },
                ];
          }),
        };
      }),
  );

  const canView = (request: FastifyRequest, specId: string): boolean =>
    request.authz.can({
      resource: SpecCapabilities,
      capability: SpecCapabilities.capabilities.View,
      scope: specScope(projectId(), specId),
    });

  done();
};
