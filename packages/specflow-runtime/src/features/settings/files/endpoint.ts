import type { TypeBoxTypeProvider } from '@fastify/type-provider-typebox';
import {
  AuthenticationRequiredErrorResponseSchema,
  AuthorizationForbiddenErrorResponseSchema,
} from '@nevo/specflow-contracts/authorization';
import { RequestErrorResponseSchema } from '@nevo/specflow-contracts/runtime';
import {
  SettingsErrorSchema,
  SettingsFileErrorSchema,
  SettingsFileQuerySchema,
} from '@nevo/specflow-contracts/settings';
import {
  WorkspaceFileContentSchema,
  type WorkspaceFileErrorCode,
} from '@nevo/specflow-contracts/workspaces';
import type { FastifyPluginCallback } from 'fastify';
import { Type } from 'typebox';

import { contractRef } from '../../../server/shared-contracts';
import { requireSettingsView, SETTINGS_UNAVAILABLE } from '../access';
import { withoutUrlCredentials } from '../preview/redact';
import type { SettingsSource } from '../read-settings';
import { readMarkdownFile } from './read-markdown-file';

const ERROR_STATUS = {
  WORKSPACE_FILE_INVALID_PATH: 400,
  WORKSPACE_FILE_ACCESS_DENIED: 403,
  WORKSPACE_FILE_NOT_FOUND: 404,
  WORKSPACE_UNAVAILABLE: 409,
  WORKSPACE_FILE_TOO_LARGE: 413,
} as const satisfies Record<WorkspaceFileErrorCode, number>;

export const settingsFileEndpoint: FastifyPluginCallback<{
  readonly source?: Pick<SettingsSource, 'projectRoot'>;
}> = (app, { source }, done) => {
  app.withTypeProvider<TypeBoxTypeProvider>().get(
    '/api/settings/file',
    {
      preHandler: requireSettingsView,
      schema: {
        tags: ['Settings'],
        summary: 'Read a Markdown file of the project folder',
        description:
          'A Markdown file of the main project folder as it is now, in the shape of the Session file read. Read-only. Requires settings.view at the global scope. The path is relative to the project folder; an absolute path, a URL and any .. are refused. reason says why a file is refused: SpecFlow never shows .env files, keys, .nevo/local and what .nevoignore names, follows no link, and Settings shows only Markdown up to 1 MiB. The user information of a URL in the text is replaced with <hidden>, so the text can differ from the file while size is that of the file. 503 SETTINGS_UNAVAILABLE means this Runtime was composed without configuration files. Cache-Control: no-store.',
        querystring: SettingsFileQuerySchema,
        response: {
          200: WorkspaceFileContentSchema,
          400: Type.Union([SettingsFileErrorSchema, contractRef(RequestErrorResponseSchema)]),
          401: contractRef(AuthenticationRequiredErrorResponseSchema),
          403: Type.Union([
            contractRef(AuthorizationForbiddenErrorResponseSchema),
            SettingsFileErrorSchema,
          ]),
          404: SettingsFileErrorSchema,
          409: SettingsFileErrorSchema,
          413: SettingsFileErrorSchema,
          503: SettingsErrorSchema,
        },
      },
    },
    async (request, reply) => {
      reply.header('Cache-Control', 'no-store');
      if (source === undefined) {
        return reply.code(503).send(SETTINGS_UNAVAILABLE);
      }

      const result = await readMarkdownFile(source.projectRoot, request.query.path);
      if (!result.ok) {
        const { code, reason, message } = result;

        return reply.code(ERROR_STATUS[code]).send({ error: message, code, reason });
      }

      return reply.code(200).send(withoutUrlCredentials(result.file));
    },
  );
  done();
};
