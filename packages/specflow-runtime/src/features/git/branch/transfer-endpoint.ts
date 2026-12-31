import type { TypeBoxTypeProvider } from '@fastify/type-provider-typebox';
import {
  BranchPullRequestSchema,
  BranchPullResultSchema,
  BranchPushRequestSchema,
  BranchPushResultSchema,
  RepositoryBranchQuerySchema,
} from '@nevo/specflow-contracts/specs';
import { pullBranch, type BranchRemoteState } from '@nevo/specflow-engine';
import type { FastifyPluginCallback, FastifyRequest } from 'fastify';

import { answerFromRemote, REMOTE_ERRORS_OF_BRANCH } from '../remote/answer';
import { presentRemote } from '../remote/present';
import { assertAskedBranch, WRITTEN_BRANCH } from './asked-branch';
import { REPOSITORY_BRANCH, type BranchWriteOptions } from './options';

const tags = ['Repository'];

/** Push and pull of a branch by its name (ADR 0044). */
export const branchTransferEndpoint: FastifyPluginCallback<BranchWriteOptions> = (
  app,
  { writes, projectId, rights },
  done,
) => {
  const typed = app.withTypeProvider<TypeBoxTypeProvider>();
  const presentFor = (request: FastifyRequest) => (state: BranchRemoteState) =>
    presentRemote(request.authz, projectId(), state, {
      push: rights.can(request, 'PushBranch'),
      pull: rights.can(request, 'UpdateBranch'),
    });

  typed.post(
    `${REPOSITORY_BRANCH}/push`,
    {
      preHandler: rights.toWrite('PushBranch'),
      schema: {
        tags,
        summary: "Push a branch to the project's Git remote",
        description:
          "The push of `/api/specs/{specId}/branch/push` for a branch by its name, also one that is checked out nowhere, with the same answers and refusals. What stands in its way is `PUSH_BLOCKED` with `blockers`: a branch SpecFlow does not write to, an agent or another operation in its checkout, a rebase (`git-operation-in-progress`) or a worktree whose folder is gone (`worktree-missing`). Uncommitted files stand in no way and are not sent. The `pre-push` hook runs in the checkout of the branch, or without one in the project's main folder. `branch` in the body is the one of the query: another one is 400 `BRANCH_UPDATE_INVALID`. Needs `spec.push-branch` and `repository.view` at the project scope `{projectId}`." +
          WRITTEN_BRANCH,
        querystring: RepositoryBranchQuerySchema,
        body: BranchPushRequestSchema,
        response: { 200: BranchPushResultSchema, ...REMOTE_ERRORS_OF_BRANCH },
      },
    },
    (request, reply) => {
      const { query, body } = request;
      const present = presentFor(request);

      return answerFromRemote(
        reply,
        present,
        writes &&
          (async () => {
            assertAskedBranch(query, body);
            const merged = await writes.merged.last(query);
            const result = await writes.host.push({ ...body, merged });

            return { ...result, state: present(result.state) };
          }),
      );
    },
  );

  typed.post(
    `${REPOSITORY_BRANCH}/pull`,
    {
      preHandler: rights.toWrite('UpdateBranch'),
      schema: {
        tags,
        summary: "Fast-forward a branch to the project's Git remote",
        description:
          'The pull of `/api/specs/{specId}/branch/pull` for a branch by its name, with the same answers. It never merges. A branch that is checked out nowhere moves alone; one that is checked out moves with the files there, and stays as it is when that checkout has uncommitted files (`dirty`) or somebody uses it (`busy`). 409 `BRANCH_BLOCKED` with `blockers`: a branch SpecFlow does not write to, a rebase (`git-operation-in-progress`), or a worktree whose folder is gone (`worktree-missing`) or that SpecFlow did not make (`worktree-unmanaged`), where it changes no files. `branch` in the body is the one of the query: another one is 400 `BRANCH_UPDATE_INVALID`. Needs `spec.update-branch` and `repository.view` at the project scope `{projectId}`.' +
          WRITTEN_BRANCH,
        querystring: RepositoryBranchQuerySchema,
        body: BranchPullRequestSchema,
        response: { 200: BranchPullResultSchema, ...REMOTE_ERRORS_OF_BRANCH },
      },
    },
    (request, reply) => {
      const { query, body } = request;
      const present = presentFor(request);

      return answerFromRemote(
        reply,
        present,
        writes &&
          (async () => {
            assertAskedBranch(query, body);
            const merged = await writes.merged.last(query);
            const { result, state } = await pullBranch(writes.engine, { ...body, merged });

            return { result, state: present(state) };
          }),
      );
    },
  );

  done();
};
