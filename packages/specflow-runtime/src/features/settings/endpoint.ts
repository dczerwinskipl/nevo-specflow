import type { TypeBoxTypeProvider } from '@fastify/type-provider-typebox';
import type { FastifyPluginCallback } from 'fastify';
import {
  AuthenticationRequiredErrorResponseSchema,
  AuthorizationForbiddenErrorResponseSchema,
} from '@nevo/specflow-contracts/authorization';
import {
  SettingsCapabilities,
  SettingsErrorSchema,
  SettingsSchema,
} from '@nevo/specflow-contracts/settings';

import { contractRef } from '../../server/shared-contracts';
import { requireCapability } from '../auth';
import { readSettings, type SettingsSource } from './read-settings';

export interface SettingsEndpointOptions {
  /** Absent (a Runtime composed without its configuration files): the read answers `503`. */
  readonly source?: Omit<SettingsSource, 'unreadable'>;
}

export const settingsEndpoint: FastifyPluginCallback<SettingsEndpointOptions> = (
  app,
  { source },
  done,
) => {
  app.withTypeProvider<TypeBoxTypeProvider>().get(
    '/api/settings',
    {
      preHandler: requireCapability({
        resource: SettingsCapabilities,
        capability: SettingsCapabilities.capabilities.View,
        // The answer covers the whole server (users, sign-in, host), so a grant limited to one
        // project does not open it.
        scope: () => ({}),
      }),
      schema: {
        tags: ['Settings'],
        summary: 'Read how this SpecFlow is set up',
        description:
          'Every setting with the value in use and where it comes from: the project file, the local file of the SpecFlow host, a product default, or nothing. Read-only. Requires settings.view at the global scope: the answer covers the whole server, so a grant limited to a project, a Specification or a Session is refused. Values are the ones the Runtime loaded at its start; git, definitions and the docs settings (documentation.root, semantic.enabled and content) are read from the files on every request, and restartRequired says that the other files changed since. Secrets are never returned: a password hash, a client secret and any configuration key the Runtime does not know to be safe (its name included) appear in the YAML as <hidden>. A part that cannot be read is unavailable inside the 200 answer. 503 SETTINGS_UNAVAILABLE means this Runtime was composed without configuration files. Cache-Control: no-store.',
        response: {
          200: SettingsSchema,
          401: contractRef(AuthenticationRequiredErrorResponseSchema),
          403: contractRef(AuthorizationForbiddenErrorResponseSchema),
          503: SettingsErrorSchema,
        },
      },
    },
    async (request, reply) => {
      reply.header('Cache-Control', 'no-store');
      if (source === undefined) {
        return reply
          .code(503)
          .send({ error: 'SETTINGS_UNAVAILABLE', code: 'SETTINGS_UNAVAILABLE' });
      }

      return reply.code(200).send(
        await readSettings({
          ...source,
          unreadable: (part, code) =>
            request.log.warn({ part, code }, 'A part of the settings cannot be read'),
        }),
      );
    },
  );
  done();
};
