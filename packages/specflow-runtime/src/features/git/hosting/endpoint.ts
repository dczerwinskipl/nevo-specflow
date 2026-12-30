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
  SquashMessageSchema,
  type ChangeRequestCheck,
} from '@nevo/specflow-contracts/specs';
import { runBranchRead } from '@nevo/specflow-engine';
import type { FastifyPluginCallback, FastifyReply, FastifyRequest } from 'fastify';
import { Type } from 'typebox';

import { contractRef } from '../../../server/shared-contracts';
import { requireCapability } from '../../auth';
import {
  branchUpdateRefusal,
  SpecCapabilities,
  specScope,
  type ProjectIdSource,
} from '../../specs';
import { mergedOf } from './merged-changes';
import type { HostedCheck } from './port';
import type { HostedBranch, HostingRead } from './reads';
import { shownChange } from './shown-change';
import { findSkipHint } from './skip-hint';
import type { ChangeRequestHost, ChangeRequestSource } from './source';

export interface HostingEndpointOptions {
  /** Absent: the routes answer 503. */
  readonly source?: ChangeRequestSource;
  readonly projectId: ProjectIdSource;
}

const errors = {
  400: contractRef(ChangeRequestErrorSchema),
  401: contractRef(AuthenticationRequiredErrorResponseSchema),
  403: contractRef(AuthorizationForbiddenErrorResponseSchema),
  409: contractRef(ChangeRequestErrorSchema),
  422: contractRef(ChangeRequestErrorSchema),
  503: contractRef(ChangeRequestErrorSchema),
} as const;

/** Also for an id of no Specification. */
const specErrors = { ...errors, 404: contractRef(ChangeRequestErrorSchema) } as const;

const DetailsParamsSchema = Type.Object({
  ...BranchUpdateSpecParamsSchema.properties,
  /** Parameters are not converted to numbers. */
  number: Type.String({ pattern: '^[1-9][0-9]{0,8}$' }),
});

function shownCheck({
  definition: _definition,
  moreMayCome: _moreMayCome,
  ...check
}: HostedCheck): ChangeRequestCheck {
  return check;
}

/**
 * The change requests of a Specification's branch and their checks, read from the project's Git host
 * (ADR 0046). Read only. Whatever the host answers is a part of a 200: without one, or without a
 * sign-in, SpecFlow works as before.
 */
export const hostingEndpoint: FastifyPluginCallback<HostingEndpointOptions> = (
  app,
  { source, projectId },
  done,
) => {
  const typed = app.withTypeProvider<TypeBoxTypeProvider>();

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
  async function hostOf(current: ChangeRequestSource) {
    const host = await current.host();
    if (host.status === 'ready') {
      return { host } as const;
    }

    const { status: reason, provider } = host;

    return {
      answer: { status: 'unavailable', reason, ...(provider ? { provider } : {}) },
    } as const;
  }

  const available = (
    { provider }: ChangeRequestHost,
    { readAt, failure }: HostingRead<unknown>,
  ) => ({
    status: 'available' as const,
    provider,
    ...(readAt !== undefined ? { readAt } : {}),
    ...(failure !== undefined ? { failure } : {}),
  });

  /**
   * The pull requests of a closed Specification are still those of its branch. It is asked first: its
   * worktree, while it is there, looks like the one of an open Specification.
   */
  async function branchOf(current: ChangeRequestSource, specId: string) {
    const closed = await current.closedBranchOf(specId).catch(() => undefined);

    return closed ? { ...closed, isClosed: true } : current.branchOf(specId);
  }

  async function answer<T>(
    reply: FastifyReply,
    action: (source: ChangeRequestSource) => Promise<T | undefined>,
  ): Promise<void> {
    reply.header('Cache-Control', 'no-store');
    if (!source) {
      await reply.code(503).send({ code: 'ENGINE_UNAVAILABLE', error: 'ENGINE_UNAVAILABLE' });

      return;
    }

    try {
      const found = await runBranchRead(() => action(source));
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
          "The pull requests from the branch of the Specification's checkout, newest first (at most 20, none from forks), read from the Git host of the project's remote. `status: unavailable` with a `reason` when there is no supported host; nothing is sent then. `ci` is the result of the checks that count: the required ones, or all of them in a repository that requires none. A host that cannot be read is 200 with `failure` and what was read before, as of `readAt`. An answer is repeated for 15 seconds. `create` says whether a new pull request makes sense: `available`, `agent-working` (it needs a push first, which waits for the agent), `update-first` (the branch does not have the merge of an earlier pull request yet, and it has new work or that is not known), `pull-first` (the remote has commits of the branch that are not here) or `nothing-new` (no code to propose, or none after the merged one); it is absent when any of the branch is open, whatever its base is, while the branch is rebased, when a push could not send it, in a fork, for a caller without `spec.push-branch`, and with `failure`. `behind` counts the commits of `integration` that the branch does not have, as of the last fetch. `headCommit` of a pull request is its newest commit at the host, and `range` what it brings (from where it left its base branch to that commit), for `/api/specs/{specId}/git/compare/{base}/{head}/changes`: only when both commits are in this repository and readable there, as nothing is fetched. `can` says what the caller may do with them. While the Specification is being closed, `can` and `create` offer nothing. Needs `spec.view`, and `repository.view` at the project scope `{projectId}`. A Specification that is closed and was closed through a pull request keeps those of its branch, also without a worktree, and `can` and `create` offer nothing. Any other one without an available checkout is 422 `BRANCH_UPDATE_UNAVAILABLE`.",
        params: BranchUpdateSpecParamsSchema,
        response: { 200: SpecChangeRequestsSchema, ...specErrors },
      },
    },
    (request, reply) =>
      answer(reply, async (current) => {
        const { answer: none, host } = await hostOf(current);
        if (host === undefined) {
          return none;
        }

        const { specId } = request.params;
        const { branch, integration, ...checkout } = await branchOf(current, specId);
        const isClosed = 'isClosed' in checkout;
        // When nobody can tell, nothing is offered either.
        const isOffering = !isClosed && !(await current.isBeingClosed(specId).catch(() => true));
        const read = branch === undefined ? {} : await host.ofBranch(branch);
        const changes = read.value?.changes ?? [];
        const [create, behind, ranges] = isClosed
          ? [undefined, undefined, []]
          : await Promise.all([
              isOffering ? creatable(request, current, read) : undefined,
              current.behind(specId),
              current.ranges(specId, changes),
            ]);

        return {
          ...available(host, read),
          changeRequests: changes.map((change, index) => shownChange(change, read, ranges[index])),
          ...(create !== undefined ? { create } : {}),
          ...(integration !== undefined ? { integration } : {}),
          ...(behind !== undefined ? { behind } : {}),
          can: {
            push: isOffering && can(request, 'PushBranch', specId),
            merge: isOffering && can(request, 'MergeChangeRequest', specId),
          },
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
          ...specErrors,
        },
      },
    },
    (request, reply) =>
      answer(reply, async (current) => {
        const { answer: none, host } = await hostOf(current);
        if (host === undefined) {
          return none;
        }

        const { specId, number } = request.params;
        const { branch, ...checkout } = await branchOf(current, specId);
        const root = 'root' in checkout ? checkout.root : undefined;
        if (branch === undefined) {
          return undefined;
        }

        const read = await host.details(Number(number), branch);
        const { value, readAt } = read;
        if (readAt === undefined) {
          return available(host, read);
        }

        if (value === undefined) {
          return undefined;
        }

        const [skipHint, [range]] = await Promise.all([
          root === undefined ? undefined : findSkipHint(root, value, Date.parse(readAt)),
          current.ranges(specId, [value.change]),
        ]);

        return {
          ...available(host, read),
          changeRequest: shownChange(value.change, read, range),
          ...(value.checks !== undefined ? { checks: value.checks.map(shownCheck) } : {}),
          ...(skipHint !== undefined ? { skipHint } : {}),
        };
      }),
  );

  typed.get(
    '/api/specs/:specId/change-requests/:number/squash-message',
    {
      preHandler: [viewSpec, viewRepository],
      schema: {
        tags: ['Specifications'],
        summary: 'Read the text a squash commit of a pull request gets',
        description:
          'The title and the body a squash of the pull request has, for a merge request to send back as the user saw them. `commitTitle` is its title with its number. `commitBody` is its description without the comments of a template, then `Co-authored-by` lines for the authors of the commits since the last merged pull request of the branch, other than who opened it; empty when there is neither. `headCommit` is the newest commit the text is about. `authorsIncomplete` when somebody may be missing: not all of these commits could be read, or title and body would have more than the 65,000 bytes a merge accepts. The text can be used all the same. It is read anew each time and never repeated, so `message` is absent with a `failure`. Access, failures and refusals are the ones of the read of one pull request.',
        params: DetailsParamsSchema,
        response: { 200: SquashMessageSchema, ...specErrors },
      },
    },
    (request, reply) =>
      answer(reply, async (current) => {
        const { answer: none, host } = await hostOf(current);
        if (host === undefined) {
          return none;
        }

        const { specId, number } = request.params;
        const { branch } = await current.branchOf(specId);
        if (branch === undefined) {
          return undefined;
        }

        const read = await host.squashMessage(Number(number), branch);
        const { value: message, failure } = read;

        return message === undefined && failure === undefined
          ? undefined
          : { ...available(host, read), ...(message !== undefined ? { message } : {}) };
      }),
  );

  typed.get(
    '/api/change-requests',
    {
      preHandler: viewRepository,
      schema: {
        tags: ['Specifications'],
        summary: 'Read the current pull request of every active Specification',
        description:
          'The pull request of each active Specification whose `spec.view` the caller has and whose branch has one, with the result of its checks: the open one, also when a newer one is merged or closed, else the newest (of the three newest of the branch). All branches are read with one request to the host, and an answer is repeated for a minute. `status`, `readAt` and `failure` are the ones of a Specification. Needs `repository.view` at the project scope `{projectId}`.',
        response: { 200: ChangeRequestOverviewSchema, ...errors },
      },
    },
    (request, reply) =>
      answer(reply, async (current) => {
        const { answer: none, host } = await hostOf(current);
        if (host === undefined) {
          return none;
        }

        const branches = await current.branches((specId) => can(request, 'View', specId));
        const read =
          branches.size === 0
            ? {}
            : await host.current([...branches.values()].map(({ branch }) => branch));

        return {
          ...available(host, read),
          specifications: [...branches].flatMap(([specId, { branch, integration }]) => {
            const change = read.value?.get(branch);

            return change === undefined
              ? []
              : [
                  {
                    specId,
                    changeRequest: shownChange(change, read),
                    ...(integration !== undefined ? { integration } : {}),
                  },
                ];
          }),
        };
      }),
  );

  const can = (
    request: FastifyRequest,
    capability: 'View' | 'PushBranch' | 'MergeChangeRequest',
    specId: string,
  ): boolean =>
    request.authz.can({
      resource: SpecCapabilities,
      capability: SpecCapabilities.capabilities[capability],
      scope: specScope(projectId(), specId),
    });

  /** Nothing without a read that succeeded: one may have been opened meanwhile. */
  const creatable = async (
    request: FastifyRequest,
    current: ChangeRequestSource,
    { value, failure }: HostingRead<HostedBranch>,
  ) => {
    const { specId } = request.params as { readonly specId: string };

    return value === undefined ||
      failure !== undefined ||
      value.fork ||
      value.changes.some(({ state }) => state === 'open') ||
      !can(request, 'PushBranch', specId)
      ? undefined
      : current.creatable(specId, mergedOf(value));
  };

  done();
};
