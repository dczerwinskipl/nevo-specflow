import type { TypeBoxTypeProvider } from '@fastify/type-provider-typebox';
import {
  BranchCommitPageSchema,
  BranchComparisonSchema,
  BranchRemoteStateSchema,
  ConflictPatchesRequestSchema,
  ConflictPatchesSchema,
  RepositoryBranchCommitsQuerySchema,
  RepositoryBranchQuerySchema,
  RepositoryBranchUpdateQuerySchema,
  RepositoryBranchUpdateSchema,
} from '@nevo/specflow-contracts/specs';
import type { FastifyPluginCallback } from 'fastify';

import { answerOfBranch, BRANCH_ERRORS, commitsAsked } from '../../specs';
import { presentRemote } from '../remote/present';
import { REPOSITORY_BRANCH, type RepositoryBranchOptions } from './options';

const tags = ['Repository'];
const BRANCH =
  ' `branch` is the raw name of a local branch, never a tag, a commit or another ref: 400 `BRANCH_UPDATE_INVALID` when Git gives no branch such a name, 404 `BRANCH_UPDATE_NOT_FOUND` when there is none, 422 `BRANCH_UPDATE_UNAVAILABLE` when it only stands for another branch, and 422 `BRANCH_UPDATE_GIT_OFF` with Git off. It is read from its own commits, wherever it is checked out; while it is rebased, from the one it was at before. Needs `repository.view` at the project scope `{projectId}`.';

/** A branch by its name against the remote and the integration branch, and its commits. */
export const branchStateEndpoint: FastifyPluginCallback<RepositoryBranchOptions> = (
  app,
  { reads, projectId, rights },
  done,
) => {
  const { view } = rights;
  const typed = app.withTypeProvider<TypeBoxTypeProvider>();

  typed.get(
    `${REPOSITORY_BRANCH}/remote`,
    {
      preHandler: view,
      schema: {
        tags,
        summary: "Read a branch against the project's Git remote",
        description:
          'The answer of `/api/specs/{specId}/branch/remote` for a branch by its name, with the commits of each side. `integration` is the integration branch the project uses for it, `blockers` what stands in the way of a push: for a branch SpecFlow does not write to, why. `can.push` and `can.pull` say whether the caller has `spec.push-branch` and `spec.update-branch` at the project scope `{projectId}`; on some Specifications only, neither. What Git printed about a failed fetch is there only with `repository.fetch`.' +
          BRANCH,
        querystring: RepositoryBranchQuerySchema,
        response: { 200: BranchRemoteStateSchema, ...BRANCH_ERRORS },
      },
    },
    (request, reply) =>
      answerOfBranch(
        reply,
        reads &&
          (async () =>
            presentRemote(request.authz, projectId(), await reads.remote(request.query), {
              push: rights.can(request, 'PushBranch'),
              pull: rights.can(request, 'UpdateBranch'),
            })),
      ),
  );

  typed.get(
    `${REPOSITORY_BRANCH}/update`,
    {
      preHandler: view,
      schema: {
        tags,
        summary: 'Read what an update of a branch would bring',
        description:
          'The preview of `/api/specs/{specId}/branch-update` for a branch by its name: the branch against its integration branch, or with `from=upstream` against the branch of the same name on the remote, as of the last fetch, and what stands in the way of a merge (`blockers`; uncommitted files are only counted). SpecFlow does not update such a branch, so `canUpdate` is `false` and there are no consequences, no start point and no fingerprint. The Git host is asked what was merged as there.' +
          BRANCH,
        querystring: RepositoryBranchUpdateQuerySchema,
        response: { 200: RepositoryBranchUpdateSchema, ...BRANCH_ERRORS },
      },
    },
    ({ query: { from, ...ref } }, reply) =>
      answerOfBranch(
        reply,
        reads &&
          (async () => ({
            kind: 'preview',
            preview: await reads.preview(ref, from),
            canUpdate: false,
            canCompare: true,
          })),
      ),
  );

  typed.get(
    `${REPOSITORY_BRANCH}/commits`,
    {
      preHandler: view,
      schema: {
        tags,
        summary: 'List the commits of a branch',
        description:
          'The list of `/api/specs/{specId}/branch/commits` for a branch by its name, with the same ranges, search and cursor.' +
          BRANCH,
        querystring: RepositoryBranchCommitsQuerySchema,
        response: { 200: BranchCommitPageSchema, ...BRANCH_ERRORS },
      },
    },
    ({ query: { branch, ...query } }, reply) =>
      answerOfBranch(
        reply,
        reads &&
          (async () => ({
            ...(await reads.commits({ branch }, commitsAsked(query))),
            canViewChanges: true,
          })),
      ),
  );

  typed.get(
    `${REPOSITORY_BRANCH}/comparison`,
    {
      preHandler: view,
      schema: {
        tags,
        summary: 'Compare a branch with its integration branch',
        description:
          'The comparison of `/api/specs/{specId}/branch/comparison` for a branch by its name. The records of a Specification (`specs/`) count as other files do. Without an integration branch it is 409 `BRANCH_UPDATE_BLOCKED`.' +
          BRANCH,
        querystring: RepositoryBranchQuerySchema,
        response: { 200: BranchComparisonSchema, ...BRANCH_ERRORS },
      },
    },
    ({ query }, reply) => answerOfBranch(reply, reads && (() => reads.comparison(query))),
  );

  typed.post(
    `${REPOSITORY_BRANCH}/comparison/conflict-patches`,
    {
      preHandler: view,
      config: { clientRead: true },
      schema: {
        tags,
        summary: 'Read the predicted conflicts of an update of a branch by its name',
        description:
          'The patches of `/api/specs/{specId}/branch/comparison/conflict-patches` for a branch by its name. A POST because a batch of long paths does not fit a URL: it reads and never writes.' +
          BRANCH,
        querystring: RepositoryBranchQuerySchema,
        body: ConflictPatchesRequestSchema,
        response: { 200: ConflictPatchesSchema, ...BRANCH_ERRORS },
      },
    },
    ({ query, body }, reply) =>
      answerOfBranch(reply, reads && (() => reads.conflictPatches(query, body))),
  );

  done();
};
