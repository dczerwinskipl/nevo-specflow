import type { TypeBoxTypeProvider } from '@fastify/type-provider-typebox';
import type { Scope } from '@nevo/authorization';
import {
  AuthenticationRequiredErrorResponseSchema,
  AuthorizationForbiddenErrorResponseSchema,
} from '@nevo/specflow-contracts/authorization';
import { RepositoryCapabilities } from '@nevo/specflow-contracts/documents';
import {
  ChangeRequestErrorSchema,
  CommitsMovePreviewSchema,
  CommitsMoveRequestSchema,
  CommitsMoveResultSchema,
  type CommitsMoveObstacle as ShownObstacle,
  type CommitsMovePreview as ShownPreview,
  type CommitsMoveResult as ShownResult,
} from '@nevo/specflow-contracts/specs';
import {
  moveCommitsToBranch,
  resumeCommitsMove,
  runBranchRead,
  type CommitsMoveObstacle,
  type CommitsMovePreview,
  type CommitsMoveResult,
  type SpecFlowEngine,
} from '@nevo/specflow-engine';
import type { FastifyPluginCallback } from 'fastify';

import { contractRef } from '../../../server/shared-contracts';
import { requireCapability } from '../../auth';
import { ProjectGitCapabilities, type ProjectIdSource } from '../../specs';
import { answer, shownCommit } from './answer';
import type { ProjectRepositoryReads } from './reads';

export interface CommitsMoveEndpointOptions {
  /** Absent: nothing is moved, and the route answers 503. */
  readonly engine?: SpecFlowEngine;
  readonly reads?: ProjectRepositoryReads;
  readonly projectId: ProjectIdSource;
}

const ROUTE = '/api/repository/integration-branch/commits-move';
const PATHS_SHOWN = 50;

const errors = {
  400: contractRef(ChangeRequestErrorSchema),
  401: contractRef(AuthenticationRequiredErrorResponseSchema),
  403: contractRef(AuthorizationForbiddenErrorResponseSchema),
  409: contractRef(ChangeRequestErrorSchema),
  422: contractRef(ChangeRequestErrorSchema),
  503: contractRef(ChangeRequestErrorSchema),
} as const;

/** The commits of the local integration branch that the remote has not, moved to a new branch. */
export const commitsMoveEndpoint: FastifyPluginCallback<CommitsMoveEndpointOptions> = (
  app,
  { engine, reads, projectId },
  done,
) => {
  const typed = app.withTypeProvider<TypeBoxTypeProvider>();
  const scope = (): Scope => {
    const project = projectId();

    return project === undefined ? {} : { projectId: project };
  };

  const preHandler = [
    // The preview lists commits.
    requireCapability({
      resource: RepositoryCapabilities,
      capability: RepositoryCapabilities.capabilities.View,
      scope,
    }),
    requireCapability({
      resource: ProjectGitCapabilities,
      capability: ProjectGitCapabilities.capabilities.Integrate,
      scope,
    }),
  ];

  // A move that a stop left in the middle is finished once the server listens.
  if (engine) {
    app.addHook('onListen', (hookDone) => {
      void resumeCommitsMove(engine).then(
        (result) => {
          if (result?.moved === false) {
            const { reason } = result.obstacle;
            app.log.warn({ reason }, 'An interrupted move of commits still waits.');
          }
        },
        (error: unknown) => {
          app.log.warn({ err: error }, 'An interrupted move of commits was not finished.');
        },
      );
      hookDone();
    });
  }

  typed.get(
    ROUTE,
    {
      preHandler,
      schema: {
        tags: ['Repository'],
        summary: 'Preview moving the unpushed commits of the integration branch to a new branch',
        description:
          'The commits that only the local integration branch has, against the branch of the remote as of the last fetch (`target`), a free name for the new branch made from the newest of them, and what stops the move now (`obstacle`). A read without network. With `activeAgain` that many Specifications which the commits archive are active again in the checkout until the new branch is merged and pulled. With `interrupted` an earlier move to `name` stopped before its end: `head` and `target` are the ones it began with, and the same request finishes it; SpecFlow tries that itself when it starts. While a move runs it is shown like that too. Files that Git was moving when it was stopped do not stand in the way; the obstacle `dirty` names the others only. `git-lock` names a lock file that is at least 10 seconds old. SpecFlow does not delete it: a person does, once no Git command is running in the repository. Needs `project-git.integrate` and `repository.view` at the project scope `{projectId}`. Git off is 422 `BRANCH_UPDATE_GIT_OFF`, and a project without an integration branch 422 `BRANCH_UPDATE_UNAVAILABLE`.',
        response: { 200: CommitsMovePreviewSchema, ...errors },
      },
    },
    (_request, reply) =>
      answer<ShownPreview>(
        reply,
        reads && (async () => shownPreview(await runBranchRead(() => reads.commitsMove()))),
      ),
  );

  typed.post(
    ROUTE,
    {
      preHandler,
      schema: {
        tags: ['Repository'],
        summary: 'Move the unpushed commits of the integration branch to a new branch',
        description:
          "Fetches, creates the branch `name` at `head`, the commit of the local integration branch, keeps that commit under `refs/nevo/main-before/` too, and then moves the integration branch to `target`, the commit of the remote's, with the files of the worktree that has it, or the branch alone when none does. The commits are on a branch at every moment, no file is overwritten, and nothing is pushed. `head` and `target` are what the caller saw: with others now nothing moves (`changed-meanwhile`). `moved: false` names the `obstacle`, and no branch or file has changed then, unless the move had been interrupted before. When the fetch fails the last fetched state counts. After a lost answer the same request is safe: it finishes the move or says that it was made. Needs `project-git.integrate` and `repository.view` at the project scope `{projectId}`. An error of Git in the middle is 503; the preview says then whether the move is `interrupted`.",
        body: CommitsMoveRequestSchema,
        response: { 200: CommitsMoveResultSchema, ...errors },
      },
    },
    (request, reply) =>
      answer<ShownResult>(
        reply,
        engine && (async () => shownResult(await moveCommitsToBranch(engine, request.body))),
      ),
  );

  done();
};

const shownPreview = ({ commits, obstacle, ...preview }: CommitsMovePreview): ShownPreview => ({
  ...preview,
  commits: commits.map(shownCommit),
  ...(obstacle ? { obstacle: shownObstacle(obstacle) } : {}),
});

const shownResult = (result: CommitsMoveResult): ShownResult =>
  result.moved ? result : { moved: false, obstacle: shownObstacle(result.obstacle) };

function shownObstacle(obstacle: CommitsMoveObstacle): ShownObstacle {
  if (obstacle.reason === 'dirty') {
    const { reason, paths } = obstacle;

    return { reason, paths: paths.slice(0, PATHS_SHOWN), count: paths.length };
  }

  return obstacle.reason === 'ignored-file-in-the-way'
    ? { ...obstacle, paths: [...obstacle.paths] }
    : obstacle;
}
