import type { TypeBoxTypeProvider } from '@fastify/type-provider-typebox';
import {
  SpecIdSchema,
  WorktreeChangesSchema,
  WorktreePatchesRequestSchema,
  WorktreePatchesSchema,
} from '@nevo/specflow-contracts/documents';
import { DocumentError } from '@nevo/specflow-engine';
import type { FastifyPluginCallback, FastifyRequest } from 'fastify';
import { Type } from 'typebox';

import {
  documentReadErrorResponses,
  documentRoute,
  documentWriteErrorResponses,
  viewGuard,
} from '../../documents';
import { requireViewWorktree, type ProjectIdSource } from '../../specs';
import { COMMIT_PATCHES_BODY_LIMIT_BYTES } from '../commit-changes/endpoint';
import type { CheckoutGitSource } from '../source';

const SpecParamsSchema = Type.Object({ specId: SpecIdSchema }, { additionalProperties: false });

export interface WorktreeChangesEndpointOptions {
  readonly source?: Pick<
    CheckoutGitSource,
    'specifications' | 'worktreeChanges' | 'worktreePatches'
  >;
  readonly projectId?: ProjectIdSource;
}

/** The changes of the uncommitted files of a Specification's checkout; the Engine owns every rule. */
export const worktreeChangesEndpoint: FastifyPluginCallback<WorktreeChangesEndpointOptions> = (
  app,
  options,
  done,
) => {
  const typed = app.withTypeProvider<TypeBoxTypeProvider>();
  const need = (): NonNullable<WorktreeChangesEndpointOptions['source']> => {
    if (!options.source) {
      throw new DocumentError('SPEC_SOURCE_UNAVAILABLE', 'Git is unavailable in this Runtime.');
    }

    return options.source;
  };

  /** The source, for a caller who may read what the uncommitted files hold. */
  const readable = async (
    request: FastifyRequest,
    specId: string,
  ): Promise<ReturnType<typeof need>> => {
    await requireViewWorktree(request.authz, options.projectId?.(), () =>
      need().specifications(specId),
    );

    return need();
  };

  typed.get(
    '/api/specs/:specId/git/worktree/changes',
    {
      onRequest: viewGuard(options.projectId),
      schema: {
        tags: ['Documents'],
        summary: 'Read the changed files of the uncommitted work of a Specification',
        description:
          'Read the manifest of every uncommitted file of the checkout of the Specification (staged or not, and files Git does not know yet; ignored ones are left out), compared with its last commit. The fields are those of the commit changes read without a commit; readAt says when. There is no limit on the number of files. content of a file is a digest of what it holds (a symbolic link: of its own target, which is never followed); a patches request sends it back, and the readiness of a branch update names the same one. unmerged marks a file in conflict, listed also when it is the same as in the last commit. Attributes come from the checkout. A hidden file is listed as in the commit changes read. Needs repository.view and repository.view-worktree at the project scope {projectId} (a Specification- or Session-scoped grant does not count; neither implies the other), and spec.view on every Specification of the checkout, because the files can be the work of any of them: else 403. Git off, an unavailable checkout or an unreadable repository is 503 SPEC_SOURCE_UNAVAILABLE with the details.cause of the commit changes read. Reads Git and the files; never writes, and takes no lock.',
        params: SpecParamsSchema,
        response: { 200: WorktreeChangesSchema, ...documentReadErrorResponses },
      },
    },
    documentRoute(async (request, reply) => {
      const { specId } = request.params;
      const source = await readable(request, specId);

      return reply.code(200).send(await source.worktreeChanges(specId));
    }),
  );

  typed.post(
    '/api/specs/:specId/git/worktree/patches',
    {
      onRequest: viewGuard(options.projectId),
      bodyLimit: COMMIT_PATCHES_BODY_LIMIT_BYTES,
      config: { oversizedBodyCode: 'DOCUMENT_TOO_LARGE', clientRead: true },
      schema: {
        tags: ['Documents'],
        summary: 'Read the patches of uncommitted files of a Specification',
        description:
          "Read the unified patches of 1 to 15 uncommitted files, each named as in the manifest with its content (absent as it was there). The request, the answers per file, the size limits and hiding are those of the commit patches read, and one more answer: stale is a file that is no longer uncommitted or no longer holds that content, before or after its patch was read; the other files are answered, and the client reads the manifest again for this one. 409 COMMIT_READ_STALE: the checkout has another last commit, or other diff settings, than the manifest's readKey names. Rights and refusals are those of the manifest. A POST because a batch of long paths does not fit a URL: it reads and never writes.",
        params: SpecParamsSchema,
        body: WorktreePatchesRequestSchema,
        response: {
          200: WorktreePatchesSchema,
          ...documentReadErrorResponses,
          415: documentWriteErrorResponses[415],
        },
      },
    },
    documentRoute(async (request, reply) => {
      const { specId } = request.params;
      const source = await readable(request, specId);

      return reply.code(200).send(await source.worktreePatches(specId, request.body));
    }),
  );

  done();
};
