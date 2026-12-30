import type { TypeBoxTypeProvider } from '@fastify/type-provider-typebox';
import {
  RepositoryCapabilities,
  SpecIdSchema,
  WorktreeChangesSchema,
  WorktreePatchesRequestSchema,
  WorktreePatchesSchema,
} from '@nevo/specflow-contracts/documents';
import { DocumentError } from '@nevo/specflow-engine';
import type { FastifyPluginCallback } from 'fastify';
import { Type } from 'typebox';

import { requireCapability } from '../../auth';
import {
  documentReadErrorResponses,
  documentRoute,
  documentWriteErrorResponses,
  viewGuard,
} from '../../documents';
import type { ProjectIdSource } from '../../specs';
import { COMMIT_PATCHES_BODY_LIMIT_BYTES } from '../commit-changes/endpoint';
import type { CheckoutGitSource } from '../source';

const SpecParamsSchema = Type.Object({ specId: SpecIdSchema }, { additionalProperties: false });

export interface WorktreeChangesEndpointOptions {
  readonly source?: Pick<CheckoutGitSource, 'worktreeChanges' | 'worktreePatches'>;
  readonly projectId?: ProjectIdSource;
}

/**
 * Who reads the content of the uncommitted files: who may see the Specification and read the
 * project's repository, as for every commit of the branch (ADR 0039). The only place that says it.
 */
const worktreeReadGuards = (projectId: ProjectIdSource | undefined) => [
  viewGuard(projectId),
  requireCapability({
    resource: RepositoryCapabilities,
    capability: RepositoryCapabilities.capabilities.View,
    scope: (): Readonly<Record<string, string>> => {
      const project = projectId?.();

      return project === undefined ? {} : { projectId: project };
    },
  }),
];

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

  typed.get(
    '/api/specs/:specId/git/worktree/changes',
    {
      onRequest: worktreeReadGuards(options.projectId),
      schema: {
        tags: ['Documents'],
        summary: 'Read the changed files of the uncommitted work of a Specification',
        description:
          'Read the manifest of every uncommitted file of the checkout of the Specification (staged or not, and files Git does not know yet; ignored ones are left out), compared with its last commit. The fields are those of the commit changes read without a commit; readAt says when. There is no limit on the number of files. content of a file is a digest of what it holds (a symbolic link: of its own target, which is never followed); a patches request sends it back, and the readiness of a branch update names the same one. unmerged marks a file in conflict, listed also when it is the same as in the last commit. Attributes come from the checkout. A hidden file is listed as in the commit changes read. Needs spec.view on the Specification and repository.view at the project scope {projectId} (a Specification- or Session-scoped grant does not count). Git off, an unavailable checkout or an unreadable repository is 503 SPEC_SOURCE_UNAVAILABLE with the details.cause of the commit changes read. Reads Git and the files; never writes, and takes no lock.',
        params: SpecParamsSchema,
        response: { 200: WorktreeChangesSchema, ...documentReadErrorResponses },
      },
    },
    documentRoute(async (request, reply) =>
      reply.code(200).send(await need().worktreeChanges(request.params.specId)),
    ),
  );

  typed.post(
    '/api/specs/:specId/git/worktree/patches',
    {
      onRequest: worktreeReadGuards(options.projectId),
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
    documentRoute(async (request, reply) =>
      reply.code(200).send(await need().worktreePatches(request.params.specId, request.body)),
    ),
  );

  done();
};
