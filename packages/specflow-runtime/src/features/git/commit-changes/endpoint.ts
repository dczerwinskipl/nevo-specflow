import type { TypeBoxTypeProvider } from '@fastify/type-provider-typebox';
import {
  CommitChangesSchema,
  CommitPatchesRequestSchema,
  CommitPatchesSchema,
  CommitShaSchema,
  RangeChangesSchema,
  RangePatchesSchema,
  RepositoryCapabilities,
  SpecIdSchema,
} from '@nevo/specflow-contracts/documents';
import { DocumentError, type CommitReadAccess } from '@nevo/specflow-engine';
import type { FastifyPluginCallback, FastifyRequest } from 'fastify';
import { Type } from 'typebox';

import {
  documentReadErrorResponses,
  documentRoute,
  documentWriteErrorResponses,
  viewGuard,
} from '../../documents';
import type { ProjectIdSource } from '../../specs';
import type { CheckoutGitSource } from '../source';

const CommitParamsSchema = Type.Object(
  { specId: SpecIdSchema, sha: CommitShaSchema },
  { additionalProperties: false },
);
const RangeParamsSchema = Type.Object(
  { specId: SpecIdSchema, base: CommitShaSchema, head: CommitShaSchema },
  { additionalProperties: false },
);

/**
 * The bound of a patches request, the same as a checkout commit request's: 15 files named by a path
 * and a previous path of up to 4096 characters each fit even when every character is written as a
 * JSON escape (`\uXXXX`, 6 bytes: about 720 KiB), with room for the JSON around them.
 */
export const COMMIT_PATCHES_BODY_LIMIT_BYTES = 1024 * 1024;

export interface CommitChangesEndpointOptions {
  readonly source?: Pick<
    CheckoutGitSource,
    'commitChanges' | 'commitPatches' | 'rangeChanges' | 'rangePatches'
  >;
  readonly projectId?: ProjectIdSource;
}

/**
 * Which commits the caller may read through a Specification (ADR 0039): with `repository.view` at the
 * Runtime's project scope `{ projectId }` (never a Specification or Session scope) every commit in the
 * history of its branch, of the integration branch or of the branch of the same name on the remote,
 * else only its agent attempt commits. Not a refusal: a commit
 * outside the caller's access reads as an unknown one.
 */
function commitReadAccess(
  request: FastifyRequest,
  projectId: ProjectIdSource | undefined,
): CommitReadAccess {
  const project = projectId?.();

  return project !== undefined &&
    request.authz.can({
      resource: RepositoryCapabilities,
      capability: RepositoryCapabilities.capabilities.View,
      scope: { projectId: project },
    })
    ? 'branch'
    : 'attempts';
}

/**
 * The changes of a commit of a Specification (#418, #428): its manifest and the patches of a batch
 * of its files, under the same View as the checkout Git state. The Engine owns every rule (which
 * commits are readable under the caller's access, the batch and size limits); the routes
 * authorize, resolve the caller's access, bound the body and answer the document failure
 * vocabulary.
 */
export const commitChangesEndpoint: FastifyPluginCallback<CommitChangesEndpointOptions> = (
  app,
  options,
  done,
) => {
  const typed = app.withTypeProvider<TypeBoxTypeProvider>();
  const need = (): NonNullable<CommitChangesEndpointOptions['source']> => {
    if (!options.source) {
      throw new DocumentError('SPEC_SOURCE_UNAVAILABLE', 'Git is unavailable in this Runtime.');
    }

    return options.source;
  };

  typed.get(
    '/api/specs/:specId/git/commits/:sha/changes',
    {
      onRequest: viewGuard(options.projectId),
      schema: {
        tags: ['Documents'],
        summary: 'Read the changed files of a commit of a Specification',
        description:
          'Read the manifest of a commit of the Specification under spec.view: every file the commit changes compared with its first parent (the empty tree for a root commit), with its status letter, previous path of a rename or copy, line counts, binary flag, modes, object kind (file, symlink, submodule), binary sizes, symlink targets and submodule ids, and kind (code or SpecFlow record); totals over every file, an opaque repository identity for client caches, and readKey, a digest of the local settings Git cannot be told to ignore (info/attributes of the repository and diff driver settings), which a patches request sends back. A file whose path or previous path the Session file viewer refuses (the built-in sensitive file rules and the .nevoignore of the checkout root) is listed with hidden: true and only its paths, status, object and kind (line counts 0, binary false, not counted in totals); a .nevoignore that exists but cannot be read fails the request closed (500). Attributes come from the tree of the commit itself, never from the checkout or the attributes files of the user, so the answer for a sha changes only with readKey. No patch content. sha is the full 40 or 64 character commit id. Readable: a commit an agent attempt of this Specification or one of its Tasks recorded, and, for a caller with repository.view at the project scope {projectId} (a Specification- or Session-scoped grant does not count), any commit in the history of the HEAD of the checkout of the Specification, of its integration branch, or of the branch of the same name on the Git remote of the project, both as of the last fetch, a merge commit included (compared with its first parent). Any other commit is 404 COMMIT_NOT_FOUND with the same body as an unknown sha, as is a commit object no longer in the repository. Git off, an unavailable checkout, a Git older than 2.41 or an unreadable repository is 503 SPEC_SOURCE_UNAVAILABLE, with details.cause: git-off, checkout-unavailable, git-version-unsupported, git-timeout, output-limit, git-output-unexpected, repository-unavailable, git-unavailable or git-failed. Reads Git; never writes.',
        params: CommitParamsSchema,
        response: { 200: CommitChangesSchema, ...documentReadErrorResponses },
      },
    },
    documentRoute(async (request, reply) => {
      return reply
        .code(200)
        .send(
          await need().commitChanges(
            request.params.specId,
            request.params.sha,
            commitReadAccess(request, options.projectId),
          ),
        );
    }),
  );

  typed.post(
    '/api/specs/:specId/git/commits/:sha/patches',
    {
      onRequest: viewGuard(options.projectId),
      bodyLimit: COMMIT_PATCHES_BODY_LIMIT_BYTES,
      config: { oversizedBodyCode: 'DOCUMENT_TOO_LARGE', clientRead: true },
      schema: {
        tags: ['Documents'],
        summary: 'Read the patches of files of a commit of a Specification',
        description:
          "Read the unified patches (Git's text with its diff --git header, 3 context lines) of 1 to 15 files of a commit of the Specification under spec.view, readable as for the changes read, each named by its manifest path and, for a rename or copy, its previous path; answered in the request's order. readKey is the manifest's: when the repository's read key has changed since (its info/attributes or a diff driver setting), the request is 409 COMMIT_READ_STALE and the client reads the manifest again. A POST because a batch of long paths does not fit a URL: it reads Git and never writes. Each file is answered on its own: patch (the text and its size), missing (the commit does not change it, or it is hidden: a hidden file or either path of a hidden rename reads exactly as an unknown one), too-large or unavailable. too-large names its limit and limitBytes, a lower bound and never the size (a client says more than limitBytes): a patch over 256 KiB is threshold unless full asks for it; full reads exactly one file, up to the 16 MiB hard cap, and a hard patch is never sent. unavailable is a file whose patch could not be read, with its cause (git-timeout, output-limit, git-output-unexpected, repository-unavailable, git-unavailable, git-failed); the other files of the batch are unaffected and asking again may help. Hiding is request-wide: a .nevoignore that exists but cannot be read (500), or a failed commit-wide read of the renames and copies that pair a path with a hidden one (503 SPEC_SOURCE_UNAVAILABLE), fails the whole request closed, never one file. Duplicate paths, full with more than one file or a missing readKey are 400 DOCUMENT_OPERATION_INVALID; a body over 1 MiB is 413 DOCUMENT_TOO_LARGE; a body that is not JSON is 415. The commit refusals are those of the changes read: 404 COMMIT_NOT_FOUND, and 503 SPEC_SOURCE_UNAVAILABLE with details.cause (git-off, checkout-unavailable, git-version-unsupported or one of the Git causes above).",
        params: CommitParamsSchema,
        body: CommitPatchesRequestSchema,
        response: {
          200: CommitPatchesSchema,
          ...documentReadErrorResponses,
          415: documentWriteErrorResponses[415],
        },
      },
    },
    documentRoute(async (request, reply) => {
      return reply
        .code(200)
        .send(
          await need().commitPatches(
            request.params.specId,
            request.params.sha,
            request.body,
            commitReadAccess(request, options.projectId),
          ),
        );
    }),
  );

  typed.get(
    '/api/specs/:specId/git/compare/:base/:head/changes',
    {
      onRequest: viewGuard(options.projectId),
      schema: {
        tags: ['Documents'],
        summary: "Read the changed files of a range of a Specification's branch",
        description:
          "Read the manifest of a range of commits (#428 B4) under spec.view, such as the Specification's branch against its integration branch or against the branch of the same name on the project's Git remote, or what a pull request brings: the tree of head compared with the tree of base, with the fields, hidden files, attributes (from the tree of head) and readKey of the commit changes read, base and head in place of parent and sha. base and head are full 40 or 64 character commit ids, validated before Git sees them. The client pins both when the owner chooses the comparison (the branch's changes: the merge base of the branch and its integration branch to the branch's HEAD; the incoming changes: the same merge base to the integration branch's HEAD) and sends the same two with every later read, so a branch that moves on never changes the range. Readable only for a caller with repository.view at the project scope {projectId} (a Specification- or Session-scoped grant does not count), when head is a commit that caller may read by the commit changes read and base is in the history of head. Any other range (an unknown commit or one that caller may not read, a base that is not in the history of head, or a caller without repository.view) is 404 COMMIT_NOT_FOUND with the same body as an unknown commit. The other refusals are those of the commit changes read. Reads Git; never writes.",
        params: RangeParamsSchema,
        response: { 200: RangeChangesSchema, ...documentReadErrorResponses },
      },
    },
    documentRoute(async (request, reply) => {
      return reply
        .code(200)
        .send(
          await need().rangeChanges(
            request.params.specId,
            request.params.base,
            request.params.head,
            commitReadAccess(request, options.projectId),
          ),
        );
    }),
  );

  typed.post(
    '/api/specs/:specId/git/compare/:base/:head/patches',
    {
      onRequest: viewGuard(options.projectId),
      bodyLimit: COMMIT_PATCHES_BODY_LIMIT_BYTES,
      config: { oversizedBodyCode: 'DOCUMENT_TOO_LARGE', clientRead: true },
      schema: {
        tags: ['Documents'],
        summary: "Read the patches of files of a range of a Specification's branch",
        description:
          "Read the unified patches of 1 to 15 files of a range of the Specification's branch (#428 B4), readable as for the range changes read, with the request, per-file answers (patch, missing, too-large, unavailable), size limits, hiding and refusals of the commit patches read; base and head are answered in place of sha. A POST because a batch of long paths does not fit a URL: it reads Git and never writes.",
        params: RangeParamsSchema,
        body: CommitPatchesRequestSchema,
        response: {
          200: RangePatchesSchema,
          ...documentReadErrorResponses,
          415: documentWriteErrorResponses[415],
        },
      },
    },
    documentRoute(async (request, reply) => {
      return reply
        .code(200)
        .send(
          await need().rangePatches(
            request.params.specId,
            request.params.base,
            request.params.head,
            request.body,
            commitReadAccess(request, options.projectId),
          ),
        );
    }),
  );

  done();
};
