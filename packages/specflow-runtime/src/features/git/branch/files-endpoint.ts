import type { TypeBoxTypeProvider } from '@fastify/type-provider-typebox';
import {
  CommitChangesSchema,
  CommitPatchesRequestSchema,
  CommitPatchesSchema,
  CommitShaSchema,
  RangeChangesSchema,
  RangePatchesSchema,
  WorktreeChangesSchema,
  WorktreePatchesRequestSchema,
  WorktreePatchesSchema,
} from '@nevo/specflow-contracts/documents';
import {
  RepositoryBranchQuerySchema,
  RepositoryBranchWorktreeSchema,
  type RepositoryBranchQuery,
} from '@nevo/specflow-contracts/specs';
import { DocumentError } from '@nevo/specflow-engine';
import type { FastifyPluginCallback, FastifyRequest } from 'fastify';
import { Type } from 'typebox';

import {
  documentReadErrorResponses,
  documentRoute,
  documentWriteErrorResponses,
} from '../../documents';
import { canViewWorktree, requireViewWorktree } from '../../specs';
import { COMMIT_PATCHES_BODY_LIMIT_BYTES } from '../commit-changes/endpoint';
import { REPOSITORY_BRANCH, type RepositoryBranchOptions } from './options';

const tags = ['Repository'];
const closed = { additionalProperties: false } as const;
const CommitParamsSchema = Type.Object({ sha: CommitShaSchema }, closed);
const RangeParamsSchema = Type.Object({ base: CommitShaSchema, head: CommitShaSchema }, closed);

const BRANCH =
  ' `branch` is the raw name of a local branch, never a tag, a commit or another ref. When Git gives no branch such a name it is 400 `DOCUMENT_OPERATION_INVALID`, when there is none 404 `COMMIT_NOT_FOUND` with `details.cause` `branch-not-found`, and 503 `SPEC_SOURCE_UNAVAILABLE` with the cause `branch-unavailable` when it only stands for another branch.';
const VIEW = ' Needs `repository.view` at the project scope `{projectId}`.';
const READABLE =
  ' Readable are the commits in the history of the branch, of its integration branch and of the branch of the same name on the remote, both as of the last fetch; any other one is 404 `COMMIT_NOT_FOUND`, as an unknown one is. The files hidden are those of the main folder of the project and of the checkout of the branch, or without one of the `.nevoignore` in its last commit, and the records of a Specification are files as any other.';
const FILES =
  ' Needs `repository.view` and `repository.view-worktree` at the project scope `{projectId}`, and `spec.view` on every Specification SpecFlow has in that checkout, also one whose files are not there any more: else 403. A branch that is checked out nowhere, or whose folder is gone, is 503 `SPEC_SOURCE_UNAVAILABLE` with the cause `checkout-unavailable`.';
const POST = ' A POST because a batch of long paths does not fit a URL: it reads and never writes.';

/** What the commits of a branch by its name and the uncommitted files of its checkout hold. */
export const branchFilesEndpoint: FastifyPluginCallback<RepositoryBranchOptions> = (
  app,
  { reads, projectId, rights: { view } },
  done,
) => {
  const typed = app.withTypeProvider<TypeBoxTypeProvider>();
  const need = (): NonNullable<RepositoryBranchOptions['reads']> => {
    if (!reads) {
      throw new DocumentError('SPEC_SOURCE_UNAVAILABLE', 'Git is unavailable in this Runtime.');
    }

    return reads;
  };

  /** The reads, for a caller who may see what the uncommitted files hold. */
  const readable = async (request: FastifyRequest, ref: RepositoryBranchQuery) => {
    await requireViewWorktree(request.authz, projectId(), () => need().specifications(ref));

    return need();
  };

  const patches = {
    onRequest: view,
    bodyLimit: COMMIT_PATCHES_BODY_LIMIT_BYTES,
    config: { oversizedBodyCode: 'DOCUMENT_TOO_LARGE', clientRead: true },
  } as const;

  typed.get(
    `${REPOSITORY_BRANCH}/commits/:sha/changes`,
    {
      onRequest: view,
      schema: {
        tags,
        summary: 'Read the changed files of a commit of a branch',
        description:
          'The manifest of `/api/specs/{specId}/git/commits/{sha}/changes` for a branch by its name.' +
          READABLE +
          BRANCH +
          VIEW,
        params: CommitParamsSchema,
        querystring: RepositoryBranchQuerySchema,
        response: { 200: CommitChangesSchema, ...documentReadErrorResponses },
      },
    },
    documentRoute(async ({ params: { sha }, query }, reply) =>
      reply.code(200).send(await need().commitChanges(query, sha)),
    ),
  );

  typed.post(
    `${REPOSITORY_BRANCH}/commits/:sha/patches`,
    {
      ...patches,
      schema: {
        tags,
        summary: 'Read the patches of files of a commit of a branch',
        description:
          'The patches of `/api/specs/{specId}/git/commits/{sha}/patches` for a branch by its name.' +
          READABLE +
          BRANCH +
          VIEW +
          POST,
        params: CommitParamsSchema,
        querystring: RepositoryBranchQuerySchema,
        body: CommitPatchesRequestSchema,
        response: {
          200: CommitPatchesSchema,
          ...documentReadErrorResponses,
          415: documentWriteErrorResponses[415],
        },
      },
    },
    documentRoute(async ({ params: { sha }, query, body }, reply) =>
      reply.code(200).send(await need().commitPatches(query, sha, body)),
    ),
  );

  typed.get(
    `${REPOSITORY_BRANCH}/compare/:base/:head/changes`,
    {
      onRequest: view,
      schema: {
        tags,
        summary: 'Read the changed files of a range of a branch',
        description:
          'The manifest of `/api/specs/{specId}/git/compare/{base}/{head}/changes` for a branch by its name: `base` is in the history of `head`.' +
          READABLE +
          BRANCH +
          VIEW,
        params: RangeParamsSchema,
        querystring: RepositoryBranchQuerySchema,
        response: { 200: RangeChangesSchema, ...documentReadErrorResponses },
      },
    },
    documentRoute(async ({ params: { base, head }, query }, reply) =>
      reply.code(200).send(await need().rangeChanges(query, base, head)),
    ),
  );

  typed.post(
    `${REPOSITORY_BRANCH}/compare/:base/:head/patches`,
    {
      ...patches,
      schema: {
        tags,
        summary: 'Read the patches of files of a range of a branch',
        description:
          'The patches of `/api/specs/{specId}/git/compare/{base}/{head}/patches` for a branch by its name.' +
          READABLE +
          BRANCH +
          VIEW +
          POST,
        params: RangeParamsSchema,
        querystring: RepositoryBranchQuerySchema,
        body: CommitPatchesRequestSchema,
        response: {
          200: RangePatchesSchema,
          ...documentReadErrorResponses,
          415: documentWriteErrorResponses[415],
        },
      },
    },
    documentRoute(async ({ params: { base, head }, query, body }, reply) =>
      reply.code(200).send(await need().rangePatches(query, base, head, body)),
    ),
  );

  typed.get(
    `${REPOSITORY_BRANCH}/worktree`,
    {
      onRequest: view,
      schema: {
        tags,
        summary: 'Read where a branch is checked out',
        description:
          'Whether the branch is checked out (`none`), in a folder that is gone (`missing`) or in one that is there, with the number of files not committed in it and the commit it is on (`head`). `head` is absent while a rebase or a bisect there is not finished: HEAD is not the branch then. `managed` says that SpecFlow made the folder, which is named and never located. `rebasing` says that a rebase of the branch is not finished there. `canViewWorktree` says whether the caller may read which files they are and what they hold (`/api/repository/branch/worktree/changes`); it is `false` also when a Specification there cannot be read.' +
          BRANCH +
          VIEW,
        querystring: RepositoryBranchQuerySchema,
        response: { 200: RepositoryBranchWorktreeSchema, ...documentReadErrorResponses },
      },
    },
    documentRoute(async ({ query, authz }, reply) => {
      const found = await need().worktree(query);

      return reply.code(200).send(
        found.state === 'present'
          ? {
              ...found,
              // Whose work is there cannot be told: how many files there are still can.
              canViewWorktree: await canViewWorktree(authz, projectId(), () =>
                need().specifications(query),
              ).catch(() => false),
            }
          : found,
      );
    }),
  );

  typed.get(
    `${REPOSITORY_BRANCH}/worktree/changes`,
    {
      onRequest: view,
      schema: {
        tags,
        summary: 'Read the changed files of the uncommitted work on a branch',
        description:
          'The manifest of `/api/specs/{specId}/git/worktree/changes` for the folder a branch is checked out in, also one SpecFlow did not make. Files are hidden by the rules of that folder and those of the main folder of the project.' +
          BRANCH +
          FILES,
        querystring: RepositoryBranchQuerySchema,
        response: { 200: WorktreeChangesSchema, ...documentReadErrorResponses },
      },
    },
    documentRoute(async (request, reply) => {
      const source = await readable(request, request.query);

      return reply.code(200).send(await source.worktreeChanges(request.query));
    }),
  );

  typed.post(
    `${REPOSITORY_BRANCH}/worktree/patches`,
    {
      ...patches,
      schema: {
        tags,
        summary: 'Read the patches of uncommitted files on a branch',
        description:
          'The patches of `/api/specs/{specId}/git/worktree/patches` for the folder a branch is checked out in, hidden as in its manifest.' +
          BRANCH +
          FILES +
          POST,
        querystring: RepositoryBranchQuerySchema,
        body: WorktreePatchesRequestSchema,
        response: {
          200: WorktreePatchesSchema,
          ...documentReadErrorResponses,
          415: documentWriteErrorResponses[415],
        },
      },
    },
    documentRoute(async (request, reply) => {
      const source = await readable(request, request.query);

      return reply.code(200).send(await source.worktreePatches(request.query, request.body));
    }),
  );

  done();
};
