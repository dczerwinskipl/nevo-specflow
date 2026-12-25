import type { TypeBoxTypeProvider } from '@fastify/type-provider-typebox';
import {
  AuthenticationRequiredErrorResponseSchema,
  AuthorizationForbiddenErrorResponseSchema,
} from '@nevo/specflow-contracts/authorization';
import {
  AgentRoleInstructionsSchema,
  AgentRoleNotFoundErrorSchema,
  SettingsErrorSchema,
} from '@nevo/specflow-contracts/settings';
import type { FastifyPluginCallback } from 'fastify';
import { Type } from 'typebox';

import { contractRef } from '../../../server/shared-contracts';
import { requireSettingsView, SETTINGS_UNAVAILABLE } from '../access';
import { withoutUrlCredentials } from '../preview/redact';
import type { SettingsSource } from '../read-settings';
import { readRoleInstructions } from './read-role-instructions';

const RoleParamsSchema = Type.Object(
  { roleId: Type.String({ minLength: 1 }) },
  { additionalProperties: false },
);

export const agentRoleInstructionsEndpoint: FastifyPluginCallback<{
  readonly source?: Pick<SettingsSource, 'projectRoot' | 'definitions'>;
}> = (app, { source }, done) => {
  app.withTypeProvider<TypeBoxTypeProvider>().get(
    '/api/settings/agent-roles/:roleId/instructions',
    {
      preHandler: requireSettingsView,
      schema: {
        tags: ['Settings'],
        summary: 'Read what an agent in a role is told to follow',
        description:
          'The skill a role works by and what it is made of, from the files of the main project folder now: a generated skill with its instructions, their conditions and files, the documents it requires and whether the file is what agents build writes; a hand-written skill, or the one SpecFlow ships, with its chapters; the text written in the file of the role. Read-only. Requires settings.view at the global scope. A missing or unusable skill and an invalid skill definition are facts of the 200 answer. The user information of a URL is replaced with <hidden>. 404 SETTINGS_AGENT_ROLE_NOT_FOUND: no valid role has this id. 503 SETTINGS_UNAVAILABLE: this Runtime was composed without configuration files, or the definitions folder cannot be read. Cache-Control: no-store.',
        params: RoleParamsSchema,
        response: {
          200: AgentRoleInstructionsSchema,
          401: contractRef(AuthenticationRequiredErrorResponseSchema),
          403: contractRef(AuthorizationForbiddenErrorResponseSchema),
          404: AgentRoleNotFoundErrorSchema,
          503: SettingsErrorSchema,
        },
      },
    },
    async (request, reply) => {
      reply.header('Cache-Control', 'no-store');
      const definitions = await source?.definitions?.();
      if (source === undefined || definitions === undefined) {
        return reply.code(503).send(SETTINGS_UNAVAILABLE);
      }

      const instructions = await readRoleInstructions(
        source.projectRoot,
        definitions,
        request.params.roleId,
      );

      return instructions === undefined
        ? reply.code(404).send({
            error: 'SETTINGS_AGENT_ROLE_NOT_FOUND',
            code: 'SETTINGS_AGENT_ROLE_NOT_FOUND',
          })
        : reply.code(200).send(withoutUrlCredentials(instructions));
    },
  );
  done();
};
