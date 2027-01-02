import type { TypeBoxTypeProvider } from '@fastify/type-provider-typebox';
import {
  ChangeRequestDetailsSchema,
  RepositoryBranchQuerySchema,
  SpecChangeRequestsSchema,
  SquashMessageSchema,
  type ChangeRequest,
} from '@nevo/specflow-contracts/specs';
import { BranchRemoteError } from '@nevo/specflow-engine';
import type { FastifyPluginCallback } from 'fastify';
import { Type } from 'typebox';

import {
  answerFromHost,
  CHANGE_REQUEST_NUMBER,
  detailsOfBranch,
  HOST_ERRORS_OF_BRANCH,
  hostOf,
  listOfBranch,
  squashMessageOfBranch,
  withoutOpenChange,
} from '../hosting/answer';
import { mergedOf } from '../hosting/merged-changes';
import type { HostedBranch, HostingRead } from '../hosting/reads';
import type { NamedBranch, NamedBranchWrites } from '../hosting/source';
import { REPOSITORY_BRANCH, type RepositoryBranchOptions } from './options';

const tags = ['Repository'];
const NumberParamsSchema = Type.Object({ number: Type.String({ pattern: CHANGE_REQUEST_NUMBER }) });

/** The change requests of a branch by its name (ADR 0046). Read only. */
export const branchChangeRequestsEndpoint: FastifyPluginCallback<
  RepositoryBranchOptions & { readonly host?: NamedBranchWrites }
> = (app, { host: source, rights }, done) => {
  const { view } = rights;
  const typed = app.withTypeProvider<TypeBoxTypeProvider>();

  typed.get(
    `${REPOSITORY_BRANCH}/change-requests`,
    {
      preHandler: view,
      schema: {
        tags,
        summary: 'Read the pull requests of a branch',
        description:
          'The list of `/api/specs/{specId}/change-requests` for a branch by its name, also for the integration branch and a protected one. `can` and `create` say what the caller may do with the rights they have at the project scope (`spec.push-branch`, `spec.merge-change-request`). `can` offers nothing for a branch of an active Specification of this computer whose files can be read, in a folder that is there and on the branch or rebasing it, because its own page does that, and while a Close of it has still something to do; `can.withheld` is then `specification`. `can.push` is then for the end of a draft; whether a new one can be created is for `create` alone, which is absent for every branch SpecFlow does not write to (`blockers` of `/api/repository/branch/remote`). An open pull request has `integrated` when the integration branch, as of the last fetch, has all of its work: a merge of its newest commit at the host changes nothing, or the integration branch has the commit and every file as the commit has it, and none of the work was merged and taken back. It is left out when that is not certain, and it is worked out here, without a further request to the host. A `range` is for `/api/repository/branch/compare/{base}/{head}/changes`. Without a supported host the name is not looked at; the refusals of `branch` are those of `/api/repository/branch/remote`. Needs `repository.view` at the project scope `{projectId}`.',
        querystring: RepositoryBranchQuerySchema,
        response: { 200: SpecChangeRequestsSchema, ...HOST_ERRORS_OF_BRANCH },
      },
    },
    (request, reply) =>
      answerFromHost(reply, source, async (current) => {
        const { answer: none, host } = await hostOf(current);
        if (host === undefined) {
          return none;
        }

        const { query: ref } = request;
        const { branch = ref.branch, integration } = await current.branchOf(ref);
        const may = {
          push: rights.can(request, 'PushBranch'),
          merge: rights.can(request, 'MergeChangeRequest'),
        };
        const [read, isWithheld] = await Promise.all([
          host.ofBranch(branch),
          (may.push || may.merge) && isForHost(current, ref).then((isOffered) => !isOffered),
        ]);
        const free = !isWithheld && may.push ? withoutOpenChange(read) : undefined;
        const [create, behind, ranges, integrated] = await Promise.all([
          free && current.creatable(ref, mergedOf(free)),
          current.behind(ref),
          current.ranges(ref, read.value?.changes ?? []),
          integratedOf(current, ref, read),
        ]);

        return {
          ...listOfBranch(host, read, { integration, behind, ranges, integrated }),
          ...(create !== undefined ? { create } : {}),
          can: isWithheld ? { push: false, merge: false, withheld: 'specification' as const } : may,
        };
      }),
  );

  typed.get(
    `${REPOSITORY_BRANCH}/change-requests/:number`,
    {
      preHandler: view,
      schema: {
        tags,
        summary: 'Read a pull request of a branch with its checks',
        description:
          'The answer of `/api/specs/{specId}/change-requests/{number}` for a branch by its name, without `skipHint`. A number that is not a pull request of this branch is 404 `CHANGE_REQUEST_NOT_FOUND`. Access and the other refusals are the ones of the list.',
        params: NumberParamsSchema,
        querystring: RepositoryBranchQuerySchema,
        response: { 200: ChangeRequestDetailsSchema, ...HOST_ERRORS_OF_BRANCH },
      },
    },
    ({ query: ref, params: { number } }, reply) =>
      answerFromHost(reply, source, async (current) => {
        const { answer: none, host } = await hostOf(current);
        if (host === undefined) {
          return none;
        }

        const { branch = ref.branch } = await current.branchOf(ref);

        return detailsOfBranch(host, Number(number), branch, {
          // The main folder can be on another branch, with other workflow files.
          root: undefined,
          ranges: (changes) => current.ranges(ref, changes),
        });
      }),
  );

  typed.get(
    `${REPOSITORY_BRANCH}/change-requests/:number/squash-message`,
    {
      preHandler: view,
      schema: {
        tags,
        summary: 'Read the text a squash commit of a pull request of a branch gets',
        description:
          'The answer of `/api/specs/{specId}/change-requests/{number}/squash-message` for a branch by its name. Access and refusals are the ones of the read of one pull request.',
        params: NumberParamsSchema,
        querystring: RepositoryBranchQuerySchema,
        response: { 200: SquashMessageSchema, ...HOST_ERRORS_OF_BRANCH },
      },
    },
    ({ query: ref, params: { number } }, reply) =>
      answerFromHost(reply, source, async (current) => {
        const { answer: none, host } = await hostOf(current);
        if (host === undefined) {
          return none;
        }

        const { branch = ref.branch } = await current.branchOf(ref);

        return squashMessageOfBranch(host, Number(number), branch);
      }),
  );

  done();
};

/** An old answer of the host confirms nothing, and a failure of Git is no error: it stays open. */
const integratedOf = (
  current: NamedBranchWrites,
  ref: NamedBranch,
  { value, failure }: HostingRead<HostedBranch>,
): Promise<readonly ChangeRequest['integrated'][]> =>
  Promise.all(
    (failure === undefined ? (value?.changes ?? []) : []).map(async (change) => {
      if (change.state !== 'open') {
        return undefined;
      }

      const work = await current.proposedWork(ref, change, mergedOf(value)).catch(() => undefined);
      if (work?.state !== 'integrated') {
        return undefined;
      }

      const { headCommit, localCommits } = work;

      return { headCommit, ...(localCommits > 0 ? { localCommits } : {}) };
    }),
  );

/** Whether they are merged and marked as ready here, and not on the page of a Specification. */
const isForHost = (current: NamedBranchWrites, ref: NamedBranch): Promise<boolean> =>
  current.assertNoSpecificationHere(ref).then(
    () => true,
    (error: unknown) => {
      if (error instanceof BranchRemoteError) {
        return false;
      }

      throw error;
    },
  );
