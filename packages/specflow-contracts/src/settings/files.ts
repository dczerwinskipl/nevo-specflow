import { Type, type Static } from 'typebox';

import { closedUnion } from '../documents/vocabulary';
import { WorkspaceFileErrorCodeSchema } from '../workspaces/files';

export const SettingsFileQuerySchema = Type.Object(
  {
    path: Type.String({
      minLength: 1,
      maxLength: 4096,
      description: 'The Markdown file, relative to the project folder.',
    }),
  },
  { additionalProperties: false },
);
export type SettingsFileQuery = Static<typeof SettingsFileQuerySchema>;

/**
 * Why Settings does not show a file:
 * - `invalid-path`: the text is not a path of a file;
 * - `outside`: the path is absolute, a URL, or has a `..`;
 * - `excluded`: a file SpecFlow never shows (`.env*`, keys, `.nevo/local`, `.nevoignore`);
 * - `link`: a symbolic link or a junction is on the path, wherever it leads;
 * - `not-a-file`: a folder;
 * - `not-markdown`: a file of another type;
 * - `too-large`: over 1 MiB;
 * - `not-found`: nothing is at the path;
 * - `unreadable`: the operating system refused the read, or the project folder is not there.
 */
export const SETTINGS_FILE_REFUSALS = [
  'invalid-path',
  'outside',
  'excluded',
  'link',
  'not-a-file',
  'not-markdown',
  'too-large',
  'not-found',
  'unreadable',
] as const;
export type SettingsFileRefusal = (typeof SETTINGS_FILE_REFUSALS)[number];

/**
 * A refusal of `GET /api/settings/file`. `code` is the one the Session's file read answers, so the
 * same viewer shows it; `reason` tells apart what one code covers.
 */
export const SettingsFileErrorSchema = Type.Object(
  {
    error: Type.String(),
    code: WorkspaceFileErrorCodeSchema,
    reason: closedUnion(SETTINGS_FILE_REFUSALS),
  },
  { additionalProperties: false },
);
export type SettingsFileError = Static<typeof SettingsFileErrorSchema>;
