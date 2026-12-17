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

import { documentReadErrorResponses, documentRoute, viewGuard } from '../../documents';
import type { ProjectIdSource } from '../../specs';
import type { CheckoutGitSource } from '../source';

const CommitParamsSchema = Type.Object(
  { specId: SpecIdSchema, sha: CommitShaSchema },
  { additionalProperties: false },
);

/**
 * The bound of a patches request: 15 files named by a path and a previous path of up to 4096
 * characters each fit with room for the JSON around them.
 */
export const COMMIT_PATCHES_BODY_LIMIT_BYTES = 128 * 1024;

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
          'Read the manifest of an agent attempt commit of the Specification under spec.view: every file the commit changes compared with its first parent (the empty tree for a root commit), with its status letter, previous path of a rename or copy, line counts, binary flag, modes, object kind (file, symlink, submodule), binary sizes, symlink targets and submodule ids, and kind (code or SpecFlow record); totals over every file, and an opaque repository identity for client caches. No patch content. sha is the full 40 or 64 character commit id; only a commit an agent attempt of this Specification or one of its Tasks recorded is readable, any other is 404 COMMIT_NOT_FOUND, as is a commit object no longer in the repository. Git off, an unavailable checkout or an unreadable repository is 503 SPEC_SOURCE_UNAVAILABLE. Reads Git; never writes.',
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
          "Read the unified patches (Git's text with its diff --git header, 3 context lines) of 1 to 15 files of an agent attempt commit of the Specification under spec.view, each named by its manifest path and, for a rename or copy, its previous path; answered in the request's order. A POST because a batch of long paths does not fit a URL: it reads Git and never writes. A patch over 256 KiB is too-large (threshold) unless full asks for it; full reads exactly one file, up to the 16 MiB hard cap (too-large, hard). A file the commit does not change is missing. Duplicate paths or full with more than one file are 400 DOCUMENT_OPERATION_INVALID; a body over 128 KiB is 413 DOCUMENT_TOO_LARGE. The commit refusals are those of the changes read (404 COMMIT_NOT_FOUND, 503 SPEC_SOURCE_UNAVAILABLE).",
        params: CommitParamsSchema,
        body: CommitPatchesRequestSchema,
        response: { 200: CommitPatchesSchema, ...documentReadErrorResponses },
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
