import type { TypeBoxTypeProvider } from '@fastify/type-provider-typebox';
import {
  CommitChangesSchema,
  CommitPatchesRequestSchema,
  CommitPatchesSchema,
  CommitShaSchema,
  SpecIdSchema,
} from '@nevo/specflow-contracts/documents';
import { DocumentError } from '@nevo/specflow-engine';
import type { FastifyPluginCallback } from 'fastify';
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

/**
 * The bound of a patches request, the same as a checkout commit request's: 15 files named by a path
 * and a previous path of up to 4096 characters each fit even when every character is written as a
 * JSON escape (`\uXXXX`, 6 bytes: about 720 KiB), with room for the JSON around them.
 */
export const COMMIT_PATCHES_BODY_LIMIT_BYTES = 1024 * 1024;

export interface CommitChangesEndpointOptions {
  readonly source?: Pick<CheckoutGitSource, 'commitChanges' | 'commitPatches'>;
  readonly projectId?: ProjectIdSource;
}

/**
 * The changes of an agent attempt commit of a Specification (#418): its manifest and the patches
 * of a batch of its files, under the same View as the checkout Git state. The Engine owns every
 * rule (which commits are readable, the batch and size limits); the routes authorize, bound the
 * body and answer the document failure vocabulary.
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
        summary: 'Read the changed files of an agent attempt commit',
        description:
          'Read the manifest of an agent attempt commit of the Specification under spec.view: every file the commit changes compared with its first parent (the empty tree for a root commit), with its status letter, previous path of a rename or copy, line counts, binary flag, modes, object kind (file, symlink, submodule), binary sizes, symlink targets and submodule ids, and kind (code or SpecFlow record); totals over every file, an opaque repository identity for client caches, and readKey, a digest of the local settings Git cannot be told to ignore (info/attributes of the repository and diff driver settings), which a patches request sends back. A file whose path or previous path the Session file viewer refuses (the built-in sensitive file rules and the .nevoignore of the checkout root) is listed with hidden: true and only its paths, status, object and kind (line counts 0, binary false, not counted in totals); a .nevoignore that exists but cannot be read fails the request closed (500). Attributes come from the tree of the commit itself, never from the checkout or the attributes files of the user, so the answer for a sha changes only with readKey. No patch content. sha is the full 40 or 64 character commit id; only a commit an agent attempt of this Specification or one of its Tasks recorded is readable, any other is 404 COMMIT_NOT_FOUND, as is a commit object no longer in the repository. Git off, an unavailable checkout, a Git older than 2.41 or an unreadable repository is 503 SPEC_SOURCE_UNAVAILABLE, with details.cause: git-off, checkout-unavailable, git-version-unsupported, git-timeout, output-limit, git-output-unexpected, repository-unavailable, git-unavailable or git-failed. Reads Git; never writes.',
        params: CommitParamsSchema,
        response: { 200: CommitChangesSchema, ...documentReadErrorResponses },
      },
    },
    documentRoute(async (request, reply) => {
      return reply
        .code(200)
        .send(await need().commitChanges(request.params.specId, request.params.sha));
    }),
  );

  typed.post(
    '/api/specs/:specId/git/commits/:sha/patches',
    {
      onRequest: viewGuard(options.projectId),
      bodyLimit: COMMIT_PATCHES_BODY_LIMIT_BYTES,
      config: { oversizedBodyCode: 'DOCUMENT_TOO_LARGE' },
      schema: {
        tags: ['Documents'],
        summary: 'Read the patches of files of an agent attempt commit',
        description:
          "Read the unified patches (Git's text with its diff --git header, 3 context lines) of 1 to 15 files of an agent attempt commit of the Specification under spec.view, each named by its manifest path and, for a rename or copy, its previous path; answered in the request's order. readKey is the manifest's: when the repository's read key has changed since (its info/attributes or a diff driver setting), the request is 409 COMMIT_READ_STALE and the client reads the manifest again. A POST because a batch of long paths does not fit a URL: it reads Git and never writes. Each file is answered on its own: patch (the text and its size), missing (the commit does not change it, or it is hidden: a hidden file or either path of a hidden rename reads exactly as an unknown one), too-large or unavailable. too-large names its limit and limitBytes, a lower bound and never the size (a client says more than limitBytes): a patch over 256 KiB is threshold unless full asks for it; full reads exactly one file, up to the 16 MiB hard cap, and a hard patch is never sent. unavailable is a file whose patch could not be read, with its cause (git-timeout, output-limit, git-output-unexpected, repository-unavailable, git-unavailable, git-failed); the other files of the batch are unaffected and asking again may help. Hiding is request-wide: a .nevoignore that exists but cannot be read (500), or a failed commit-wide read of the renames and copies that pair a path with a hidden one (503 SPEC_SOURCE_UNAVAILABLE), fails the whole request closed, never one file. Duplicate paths, full with more than one file or a missing readKey are 400 DOCUMENT_OPERATION_INVALID; a body over 1 MiB is 413 DOCUMENT_TOO_LARGE; a body that is not JSON is 415. The commit refusals are those of the changes read: 404 COMMIT_NOT_FOUND, and 503 SPEC_SOURCE_UNAVAILABLE with details.cause (git-off, checkout-unavailable, git-version-unsupported or one of the Git causes above).",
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
        .send(await need().commitPatches(request.params.specId, request.params.sha, request.body));
    }),
  );

  done();
};
