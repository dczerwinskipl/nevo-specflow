import type { TypeBoxTypeProvider } from '@fastify/type-provider-typebox';
import {
  ChangeRequestDetailsSchema,
  RepositoryBranchQuerySchema,
  SpecChangeRequestsSchema,
} from '@nevo/specflow-contracts/specs';
import type { FastifyPluginCallback } from 'fastify';
import { Type } from 'typebox';

import {
  answerFromHost,
  CHANGE_REQUEST_NUMBER,
  detailsOfBranch,
  HOST_ERRORS_OF_BRANCH,
  hostOf,
  listOfBranch,
} from '../hosting/answer';
import type { BranchesOnHost, NamedBranch } from '../hosting/source';
import { REPOSITORY_BRANCH, type RepositoryBranchOptions } from './options';

const tags = ['Repository'];
const NumberParamsSchema = Type.Object({ number: Type.String({ pattern: CHANGE_REQUEST_NUMBER }) });

/** The change requests of a branch by its name (ADR 0046). Read only. */
export const branchChangeRequestsEndpoint: FastifyPluginCallback<
  RepositoryBranchOptions & { readonly host?: BranchesOnHost<NamedBranch> }
> = (app, { host: source, view }, done) => {
  const typed = app.withTypeProvider<TypeBoxTypeProvider>();

  typed.get(
    `${REPOSITORY_BRANCH}/change-requests`,
    {
      preHandler: view,
      schema: {
        tags,
        summary: 'Read the pull requests of a branch',
        description:
          'The list of `/api/specs/{specId}/change-requests` for a branch by its name, also for the integration branch and a protected one. SpecFlow does not write to such a branch: `can` offers nothing and there is no `create`. A `range` is for `/api/repository/branch/compare/{base}/{head}/changes`. Without a supported host the name is not looked at; the refusals of `branch` are those of `/api/repository/branch/remote`. Needs `repository.view` at the project scope `{projectId}`.',
        querystring: RepositoryBranchQuerySchema,
        response: { 200: SpecChangeRequestsSchema, ...HOST_ERRORS_OF_BRANCH },
      },
    },
    ({ query: ref }, reply) =>
      answerFromHost(reply, source, async (current) => {
        const { answer: none, host } = await hostOf(current);
        if (host === undefined) {
          return none;
        }

        const { branch = ref.branch, integration } = await current.branchOf(ref);
        const read = await host.ofBranch(branch);
        const [behind, ranges] = await Promise.all([
          current.behind(ref),
          current.ranges(ref, read.value?.changes ?? []),
        ]);

        return {
          ...listOfBranch(host, read, { integration, behind, ranges }),
          can: { push: false, merge: false },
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

  done();
};
