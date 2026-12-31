import type { TypeBoxTypeProvider } from '@fastify/type-provider-typebox';
import {
  ChangeRequestCreationParamsSchema,
  ChangeRequestCreationProgressSchema,
  CloseChangeRequestRequestSchema,
  CloseChangeRequestResultSchema,
  CreateChangeRequestRequestSchema,
  CreateChangeRequestResultSchema,
  MergeChangeRequestRequestSchema,
  MergeChangeRequestResultSchema,
  NewChangeRequestSchema,
  ReadyChangeRequestResultSchema,
  RepositoryBranchQuerySchema,
} from '@nevo/specflow-contracts/specs';
import type { FastifyPluginCallback } from 'fastify';
import { Type } from 'typebox';

import { CHANGE_REQUEST_NUMBER } from '../hosting/answer';
import {
  answerWrite,
  assertMessageFits,
  markReadyOf,
  mergeOf,
  newChangeRequestOf,
  NOT_FETCHED,
  readyHost,
  WRITE_ERRORS,
} from '../hosting/writes/actions';
import { closeIntegratedChange } from '../hosting/writes/close';
import { createChangeRequest } from '../hosting/writes/create';
import { creationStages } from '../hosting/writes/creation-stages';
import { assertAskedBranch, NAMED_BRANCH, WRITTEN_BRANCH } from './asked-branch';
import { REPOSITORY_BRANCH, type BranchWriteOptions } from './options';

const tags = ['Repository'];
const NumberParamsSchema = Type.Object({ number: Type.String({ pattern: CHANGE_REQUEST_NUMBER }) });
const CreationParamsSchema = Type.Object({
  operationId: ChangeRequestCreationParamsSchema.properties.operationId,
});
const NEEDS_PUSH =
  ' Needs `spec.push-branch` and `repository.view` at the project scope `{projectId}`.';
/** Only the host acts, by its own rules: SpecFlow is not stricter. */
const OF_SPECIFICATION =
  ' A branch of an active Specification of this computer whose files can be read, in a folder that is there and on the branch or rebasing it, is 409 `BRANCH_BLOCKED` with the blocker `specification-branch`, because its own page does that; so is one whose Close has still something to do. Nothing else is refused before the host is asked, also for the integration branch, a protected one or a name SpecFlow does not write to.';

/** What SpecFlow writes to the Git host for a branch by its name (ADR 0048). */
export const branchChangeRequestWritesEndpoint: FastifyPluginCallback<BranchWriteOptions> = (
  app,
  { writes, rights },
  done,
) => {
  const typed = app.withTypeProvider<TypeBoxTypeProvider>();
  const host = writes?.host;
  const stages = creationStages();
  const push = rights.toWrite('PushBranch');

  typed.get(
    `${REPOSITORY_BRANCH}/change-requests/new`,
    {
      preHandler: push,
      schema: {
        tags,
        summary: 'Read what a new pull request of a branch starts with',
        description:
          "The answer of `/api/specs/{specId}/change-requests/new` for a branch by its name. `title` is the subject of its only commit that is not proposed yet, else the name of the branch in words, with a type where most titles on the integration branch have one; `description` is the repository's template with the subjects of several commits (at most the 20 newest). There is no `form` and no `create` for a branch SpecFlow does not write to: `blockers` of `/api/repository/branch/remote` says why." +
          NEEDS_PUSH +
          WRITTEN_BRANCH,
        querystring: RepositoryBranchQuerySchema,
        response: { 200: NewChangeRequestSchema, ...WRITE_ERRORS },
      },
    },
    ({ query }, reply) =>
      answerWrite(
        reply,
        host && (() => newChangeRequestOf(host, query, () => Promise.resolve(true))),
      ),
  );

  typed.post(
    `${REPOSITORY_BRANCH}/change-requests`,
    {
      preHandler: push,
      schema: {
        tags,
        summary: 'Create a pull request of a branch',
        description:
          'The creation of `/api/specs/{specId}/change-requests` for a branch by its name, with the push it needs and the same results and refusals. What stands in the way of that push is 409 `PUSH_BLOCKED` with `blockers`. `branch` in the body is the one of the query: another one is 400 `BRANCH_UPDATE_INVALID`.' +
          ' A branch it does not write to is 409 `BRANCH_BLOCKED` with `blockers`.' +
          NEEDS_PUSH +
          WRITTEN_BRANCH,
        querystring: RepositoryBranchQuerySchema,
        body: CreateChangeRequestRequestSchema,
        response: { 200: CreateChangeRequestResultSchema, ...WRITE_ERRORS },
      },
    },
    ({ query, body: { operationId, ...input } }, reply) =>
      answerWrite(
        reply,
        host &&
          (async () => {
            assertAskedBranch(query, input);

            return stages.run({ of: query.branch, operationId, occupants: [] }, async (enter) => {
              await host.assertWritable(query);

              return createChangeRequest(host, await readyHost(host), query, input, enter);
            });
          }),
      ),
  );

  typed.get(
    `${REPOSITORY_BRANCH}/change-requests/new/:operationId/stage`,
    {
      preHandler: push,
      schema: {
        tags,
        summary: 'Read the stage of the creation of a pull request of a branch',
        description:
          'The answer of `/api/specs/{specId}/change-requests/new/{operationId}/stage` for a creation of a branch by its name. `unknown` also for a name of no branch: only memory is read.' +
          NEEDS_PUSH,
        params: CreationParamsSchema,
        querystring: RepositoryBranchQuerySchema,
        response: {
          200: ChangeRequestCreationProgressSchema,
          400: WRITE_ERRORS[400],
          401: WRITE_ERRORS[401],
          403: WRITE_ERRORS[403],
        },
      },
    },
    async ({ query: { branch }, params: { operationId } }, reply) => {
      reply.header('Cache-Control', 'no-store');

      return {
        operationId,
        stage: stages.find(branch, operationId)?.stage ?? ('unknown' as const),
      };
    },
  );

  typed.post(
    `${REPOSITORY_BRANCH}/change-requests/:number/ready`,
    {
      preHandler: push,
      schema: {
        tags,
        summary: 'Mark a draft pull request of a branch as ready for review',
        description:
          'As `/api/specs/{specId}/change-requests/{number}/ready` for a branch by its name. A number that is not a pull request of this branch is 404 `CHANGE_REQUEST_NOT_FOUND`.' +
          OF_SPECIFICATION +
          NEEDS_PUSH +
          NAMED_BRANCH,
        params: NumberParamsSchema,
        querystring: RepositoryBranchQuerySchema,
        response: { 200: ReadyChangeRequestResultSchema, ...WRITE_ERRORS },
      },
    },
    ({ query, params: { number } }, reply) =>
      answerWrite(
        reply,
        host &&
          (async () => {
            await host.assertNoSpecificationHere(query);

            return markReadyOf(host, query, Number(number));
          }),
      ),
  );

  typed.post(
    `${REPOSITORY_BRANCH}/change-requests/:number/merge`,
    {
      preHandler: rights.toWrite('MergeChangeRequest'),
      schema: {
        tags,
        summary: 'Merge a pull request of a branch',
        description:
          'The merge of `/api/specs/{specId}/change-requests/{number}/merge` for a branch by its name: the same checks of the pull request as it is at the host, the same results, and the fetch after it. No branch and no worktree is deleted. A number that is not a pull request of this branch is 404 `CHANGE_REQUEST_NOT_FOUND`.' +
          OF_SPECIFICATION +
          ' Needs `spec.merge-change-request` and `repository.view` at the project scope `{projectId}`.' +
          NAMED_BRANCH,
        params: NumberParamsSchema,
        querystring: RepositoryBranchQuerySchema,
        body: MergeChangeRequestRequestSchema,
        response: { 200: MergeChangeRequestResultSchema, ...WRITE_ERRORS },
      },
    },
    ({ query, params: { number }, body, log }, reply) =>
      answerWrite(
        reply,
        host &&
          (async () => {
            assertMessageFits(body);
            await host.assertNoSpecificationHere(query);

            return mergeOf(host, query, Number(number), body, (error) => {
              log.warn({ err: error }, NOT_FETCHED);
            });
          }),
      ),
  );

  typed.post(
    `${REPOSITORY_BRANCH}/change-requests/:number/close`,
    {
      preHandler: rights.toWrite('MergeChangeRequest'),
      schema: {
        tags,
        summary: 'Close a pull request whose work the integration branch already has',
        description:
          'Closes an open pull request without a merge, only when it is confirmed that the integration branch has all of its work. The host is asked for the pull request and the remote is fetched, the work is compared under the lock of the project, and the pull request is read once more right before it is closed: it is open into the integration branch, `headCommit` is still its newest commit, and what `integrated` in `/api/repository/branch/change-requests` says holds for it. Otherwise it stays open and `reason` says why. One that is closed already answers `closed`, and one that somebody merged answers `merged`. No branch is deleted, neither here nor at the host, and commits that are only on the local branch stay there. While SpecFlow merges the pull request it is 409 `CHANGE_REQUEST_BUSY`. A number that is not a pull request of this branch is 404 `CHANGE_REQUEST_NOT_FOUND`.' +
          OF_SPECIFICATION +
          ' Needs `spec.merge-change-request` and `repository.view` at the project scope `{projectId}`.' +
          NAMED_BRANCH,
        params: NumberParamsSchema,
        querystring: RepositoryBranchQuerySchema,
        body: CloseChangeRequestRequestSchema,
        response: { 200: CloseChangeRequestResultSchema, ...WRITE_ERRORS },
      },
    },
    ({ query, params: { number }, body }, reply) =>
      answerWrite(
        reply,
        host &&
          (async () => {
            await host.assertNoSpecificationHere(query);

            return closeIntegratedChange(host, query, Number(number), body);
          }),
      ),
  );

  done();
};
