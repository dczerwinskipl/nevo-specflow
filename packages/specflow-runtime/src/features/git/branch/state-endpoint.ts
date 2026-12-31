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
  RepositoryBranchUpdateRequestSchema,
  RepositoryBranchUpdateResultSchema,
  RepositoryBranchUpdateSchema,
} from '@nevo/specflow-contracts/specs';
import { updateNamedBranch, type NamedUpdateResult } from '@nevo/specflow-engine';
import type { FastifyPluginCallback } from 'fastify';

import { answerOfBranch, BRANCH_ERRORS, commitsAsked } from '../../specs';
import { presentRemote } from '../remote/present';
import { WRITTEN_BRANCH } from './asked-branch';
import { REPOSITORY_BRANCH, type BranchWriteOptions } from './options';

const tags = ['Repository'];
const BRANCH =
  ' `branch` is the raw name of a local branch, never a tag, a commit or another ref: 400 `BRANCH_UPDATE_INVALID` when Git gives no branch such a name, 404 `BRANCH_UPDATE_NOT_FOUND` when there is none, 422 `BRANCH_UPDATE_UNAVAILABLE` when it only stands for another branch, and 422 `BRANCH_UPDATE_GIT_OFF` with Git off. It is read from its own commits, wherever it is checked out; while it is rebased, from the one it was at before. Needs `repository.view` at the project scope `{projectId}`.';

/**
 * A branch by its name against the remote and the integration branch, its commits, and its update from
 * the integration branch.
 */
export const branchStateEndpoint: FastifyPluginCallback<BranchWriteOptions> = (
  app,
  { reads, writes, projectId, rights },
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
          'The preview of `/api/specs/{specId}/branch-update` for a branch by its name: the branch against its integration branch, or with `from=upstream` against the branch of the same name on the remote, as of the last fetch, and what stands in the way of an update (`blockers`; uncommitted files are only counted). There are no consequences and no start point. The conflicts the update would stop at are in `/api/repository/branch/comparison`. `canUpdate` says whether the caller has `spec.update-branch` at the project scope `{projectId}`, and `fingerprint` is for the update. With `from=upstream` there is none and `canUpdate` is `false`: SpecFlow only shows it. The Git host is asked what was merged as there.' +
          BRANCH,
        querystring: RepositoryBranchUpdateQuerySchema,
        response: { 200: RepositoryBranchUpdateSchema, ...BRANCH_ERRORS },
      },
    },
    (request, reply) => {
      const { from, ...ref } = request.query;

      return answerOfBranch(
        reply,
        reads &&
          (async () => ({
            kind: 'preview',
            preview: await reads.preview(ref, from),
            canUpdate:
              writes !== undefined && from !== 'upstream' && rights.can(request, 'UpdateBranch'),
            canCompare: true,
          })),
      );
    },
  );

  typed.post(
    `${REPOSITORY_BRANCH}/update`,
    {
      preHandler: rights.toWrite('UpdateBranch'),
      schema: {
        tags,
        summary: 'Update a branch from its integration branch',
        description:
          'Merges the integration branch, as of the last fetch, into a branch by its name, only when Git can do that without a conflict. The merge is made without a checkout. A clean one gets a merge commit, as for the branch of a Specification, and the branch moves to it in one step: alone when it is checked out nowhere, else with the files of its checkout, as in a pull. With conflicts `reason` is `conflicts` with the files, and nothing has changed: no merge to continue or to abort is left. `previewFingerprint` is the one of the preview: with another branch, integration branch, checkout or merged pull request now it is 409 `BRANCH_UPDATE_STALE`. The Git host is asked anew, and what it said last counts when it does not answer in 3 seconds. A preview with `merged.takenBack` needs `takenBack`, or it is 409 `BRANCH_UPDATE_CONFIRMATION_REQUIRED`. 409 `BRANCH_UPDATE_BLOCKED` has the `blockers` of the preview: besides a branch SpecFlow does not write to, a checkout that somebody uses or with uncommitted files, a worktree SpecFlow did not make (`worktree-unmanaged`) or whose folder is gone (`worktree-missing`), Git before 2.41 (`git-too-old`), and settings with which a merge in a checkout can end otherwise (`merge-settings`); or it has the reason `merge-failed`. Needs `spec.update-branch` and `repository.view` at the project scope `{projectId}`.' +
          WRITTEN_BRANCH,
        querystring: RepositoryBranchQuerySchema,
        body: RepositoryBranchUpdateRequestSchema,
        response: { 200: RepositoryBranchUpdateResultSchema, ...BRANCH_ERRORS },
      },
    },
    ({ query: { branch }, body }, reply) =>
      answerOfBranch(
        reply,
        writes &&
          (async () =>
            shownResult(
              await updateNamedBranch(writes.engine, {
                branch,
                ...body,
                merged: await writes.merged.read({ branch }, { fresh: true }),
              }),
            )),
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

/** Which files are not committed is for who may read them. */
const shownResult = (result: NamedUpdateResult): object =>
  !result.updated && result.reason === 'dirty' ? { updated: false, reason: 'dirty' } : result;
