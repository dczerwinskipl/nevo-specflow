import { Type } from 'typebox';
import type { PublicClosing } from '@nevo/specflow-engine';
import type { TypeBoxTypeProvider } from '@fastify/type-provider-typebox';
import type { FastifyPluginCallback } from 'fastify';
import {
  AuthenticationRequiredErrorResponseSchema,
  AuthorizationForbiddenErrorResponseSchema,
} from '@nevo/specflow-contracts/authorization';
import { SpecCapabilities } from '@nevo/specflow-contracts/specs';
import { SpecificationReadErrorSchema } from '@nevo/specflow-contracts/specs/workspace';
import {
  SpecsOverviewQuerySchema,
  SpecsOverviewReadErrorSchema,
  SpecsOverviewSchema,
  type CurrentSpecSectionId,
  type SpecsOverviewReadError,
} from '@nevo/specflow-contracts/specs/overview';

import { requireCapabilityInAnyScope } from '../../auth';
import type { Closings } from '../closing/closings';
import { seesRepository } from '../closing/shown';
import type { ProjectIdSource } from '../scope';
import type { SpecsOverviewRepository } from './repository/read-repository';
import { isSpecsSourceError, SpecsReadError } from '../read/error';
import { getArchiveOverview } from './archive/get-overview';
import { getCurrentOverview } from './current/get-overview';
import type { OverviewRowAttentionSources } from './current/row-attention';
import { contractRef } from '../../../server/shared-contracts';

export interface SpecsOverviewEndpointOptions {
  readonly repository?: SpecsOverviewRepository;
  readonly currentSections: readonly CurrentSpecSectionId[];
  /** The Runtime's project; see `specScope`. */
  readonly projectId?: ProjectIdSource;
  /** The rest of each Overview's Requires attention, for the list rows (project mode). */
  readonly rowAttention?: OverviewRowAttentionSources;
  /** How a closing of a row is shown to the caller. */
  readonly closings?: Closings;
}

export const specsOverviewEndpoint: FastifyPluginCallback<SpecsOverviewEndpointOptions> = (
  app,
  options,
  done,
) => {
  app.withTypeProvider<TypeBoxTypeProvider>().get(
    '/api/specs/overview',
    {
      preHandler: requireCapabilityInAnyScope({
        resource: SpecCapabilities,
        capability: SpecCapabilities.capabilities.View,
      }),
      schema: {
        tags: ['Specifications'],
        summary: 'Read the Specifications overview',
        description:
          'Reads the Current or Archive Specifications collection. Omitted collection selects Current; unknown values or extra query keys are rejected. Requires spec.view in at least one scope before accessing the repository, then filters each row using the server-derived Specification scope; no visible rows is a valid 200 response. Classification and sections are Runtime-owned; clients must not derive a new classification from signals. A Specification that is being closed through a pull request has closing; from its closedAt on it is in Archive. Current and Archive are independent projections, and the separate operations list is never embedded in this response. An invalid project Git policy does not by itself block the read. Cache-Control: no-store.',
        querystring: SpecsOverviewQuerySchema,
        response: {
          200: SpecsOverviewSchema,
          503: Type.Union([
            SpecsOverviewReadErrorSchema,
            contractRef(SpecificationReadErrorSchema),
          ]),
          401: contractRef(AuthenticationRequiredErrorResponseSchema),
          403: contractRef(AuthorizationForbiddenErrorResponseSchema),
        },
      },
    },
    async (request, reply) => {
      reply.header('Cache-Control', 'no-store');
      if (!options.repository) {
        return reply.code(503).send({ error: 'specification_source_unavailable' });
      }

      const { closings } = options;
      const shown = closings
        ? { showClosing: (closing: PublicClosing) => closings.show(closing, request.authz) }
        : {};
      try {
        return await (request.query.collection === 'archive'
          ? getArchiveOverview({
              authorization: request.authz,
              repository: options.repository,
              projectId: options.projectId?.(),
              seesRepository: seesRepository(request.authz, options.projectId?.()),
              ...shown,
            })
          : getCurrentOverview({
              authorization: request.authz,
              repository: options.repository,
              sections: options.currentSections,
              projectId: options.projectId?.(),
              ...(options.rowAttention ? { rowAttention: options.rowAttention } : {}),
              log: request.log,
              ...shown,
            }));
      } catch (error) {
        const code = readErrorCode(error);
        if (!code) {
          throw error;
        }

        return reply.code(503).send({ error: code, code });
      }
    },
  );

  done();
};

function readErrorCode(error: unknown): SpecsOverviewReadError['code'] | undefined {
  if (error instanceof SpecsReadError && error.code === 'ENGINE_UNAVAILABLE') {
    return error.code;
  }

  return isSpecsSourceError(error) ? 'SPEC_SOURCE_UNAVAILABLE' : undefined;
}
