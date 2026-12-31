import type { TypeBoxTypeProvider } from '@fastify/type-provider-typebox';
import type { FastifyPluginCallback } from 'fastify';
import {
  SpecificationReadErrorSchema,
  SpecificationWorkspaceParamsSchema,
  SpecificationWorkspaceResponseSchema,
} from '@nevo/specflow-contracts/specs/workspace';
import {
  AuthenticationRequiredErrorResponseSchema,
  AuthorizationForbiddenErrorResponseSchema,
} from '@nevo/specflow-contracts/authorization';
import { SpecCapabilities } from '@nevo/specflow-contracts/specs';
import { requireCapability } from '../../auth';
import type { Closings } from '../closing/closings';
import { seesRepository } from '../closing/shown';
import { specScope, type ProjectIdSource } from '../scope';
import { checkoutProblemOf, isSpecsSourceError } from '../read/error';
import type { SpecificationWorkspaceRepository, WorkspaceContributions } from './repository';
import { readAuthorizedWorkspace } from './read-authorized-workspace';
import type { SessionReferenceOwner } from '../../sessions';
import { contractRef } from '../../../server/shared-contracts';

export interface SpecificationWorkspaceEndpointOptions {
  readonly repository?: SpecificationWorkspaceRepository;
  readonly contributions?: WorkspaceContributions;
  readonly sessions?: SessionReferenceOwner;
  /** The Runtime's project; see `specScope`. */
  readonly projectId?: ProjectIdSource;
  readonly closings?: Closings;
}

export const specificationWorkspaceEndpoint: FastifyPluginCallback<
  SpecificationWorkspaceEndpointOptions
> = (app, options, done) => {
  const authorization = requireCapability({
    resource: SpecCapabilities,
    capability: SpecCapabilities.capabilities.View,
    scope: (request) =>
      specScope(options.projectId?.(), (request.params as { specId: string }).specId),
  });

  app.withTypeProvider<TypeBoxTypeProvider>().get(
    '/api/specs/:specId/workspace',
    {
      preHandler: authorization,
      schema: {
        tags: ['Specifications'],
        summary: 'Read the workspace view of a Specification',
        description:
          'Read the bounded Specification Workspace composition. Requires spec.view at trusted {projectId,specId}; individual Session rows, attention and activity require session.view at a trusted Session scope. An available empty section is a successful read, not a missing adapter. Project mode never falls back to demo data. 404 specification_not_found is an unknown Specification; 503 specification_source_unavailable is a failed canonical source or composition. No full Task or document body is embedded. Cache-Control: no-store.',
        params: SpecificationWorkspaceParamsSchema,
        response: {
          200: SpecificationWorkspaceResponseSchema,
          401: contractRef(AuthenticationRequiredErrorResponseSchema),
          403: contractRef(AuthorizationForbiddenErrorResponseSchema),
          404: contractRef(SpecificationReadErrorSchema),
          503: contractRef(SpecificationReadErrorSchema),
        },
      },
    },
    async (request, reply) => {
      reply.header('Cache-Control', 'no-store');
      let result: Awaited<ReturnType<typeof readAuthorizedWorkspace>>;
      try {
        result = await readAuthorizedWorkspace(
          options.repository,
          options.contributions,
          request.params.specId,
          request.authz,
          options.sessions,
          options.projectId?.(),
        );
      } catch (error) {
        // Authorization failures and defects keep their own handling; only a failing canonical
        // source is an unavailable read.
        if (!isSpecsSourceError(error)) {
          throw error;
        }

        return reply.code(503).send({
          error: 'specification_source_unavailable',
          ...checkoutProblemOf(error),
        });
      }

      if (result.kind === 'ok') {
        const { closings } = options;
        const { closing, closed } = (await closings?.readOfIfReadable(request.params.specId)) ?? {};
        const { changeRequest, branchRequest } =
          closed && seesRepository(request.authz, options.projectId?.()) ? closed : {};

        return {
          ...result.value,
          ...(closings && closing ? { closing: closings.show(closing, request.authz) } : {}),
          ...(closed ? { closedAt: closed.closedAt } : {}),
          ...(changeRequest ? { archiveChangeRequest: changeRequest } : {}),
          ...(branchRequest ? { branchChangeRequest: branchRequest } : {}),
        };
      }

      if (result.kind === 'not_found') {
        return reply.code(404).send({ error: 'specification_not_found' });
      }

      return reply.code(503).send({ error: 'specification_source_unavailable' });
    },
  );

  done();
};
