import type { TypeBoxTypeProvider } from '@fastify/type-provider-typebox';
import {
  CloseSpecParamsSchema,
  SpecCapabilities,
  SpecificationClosingReadSchema,
} from '@nevo/specflow-contracts/specs';
import type { FastifyPluginCallback } from 'fastify';

import { requireCapability } from '../../auth';
import { answerClose, errors, type CloseAnswerOptions } from '../close/answers';
import { specScope } from '../scope';
import type { Closings } from './closings';

export interface SpecificationClosingEndpointOptions extends CloseAnswerOptions {
  readonly closings?: Closings;
}

export const specificationClosingEndpoint: FastifyPluginCallback<
  SpecificationClosingEndpointOptions
> = (app, { closings, ...options }, done) => {
  app.withTypeProvider<TypeBoxTypeProvider>().get(
    '/api/specs/:specId/closing',
    {
      preHandler: requireCapability({
        resource: SpecCapabilities,
        capability: SpecCapabilities.capabilities.View,
        scope: (request) =>
          specScope(
            options.engine?.context.project.projectId,
            (request.params as { specId: string }).specId,
          ),
      }),
      schema: {
        tags: ['Specifications'],
        summary: 'Read how a Specification is being closed',
        description:
          'Read the Close of the Specification that goes through a pull request: its step, what it waits for, and closedAt once the integration branch has the archive. closing is absent when there is none, also after it is over or was cancelled. Requires spec.view; the pull request is named only to a caller with repository.view, and no file or path to anybody. The Runtime goes on with the Close by itself about once a minute, so this route reads only what is recorded and never asks the Git host.',
        params: CloseSpecParamsSchema,
        response: {
          200: SpecificationClosingReadSchema,
          ...errors,
        },
      },
    },
    async (request, reply) =>
      answerClose(options, request, reply, async () => {
        const closing = (await closings?.list())?.get(request.params.specId);

        return reply
          .code(200)
          .send(closing && closings ? { closing: closings.show(closing, request.authz) } : {});
      }),
  );

  done();
};
