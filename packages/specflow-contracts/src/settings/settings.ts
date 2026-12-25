import { Type, type Static } from 'typebox';

import { SignInSettingsSchema, UserRoleSchema, UsersSettingsSchema } from './access';
import {
  AgentSettingsSchema,
  DocumentationSettingsSchema,
  ExecutionSettingsSchema,
  GitSettingsSchema,
  ProjectSettingsSchema,
  ServerSettingsSchema,
} from './configuration';
import { DefinitionSettingsSchema } from './definitions';

/**
 * `GET /api/settings`: how this SpecFlow is set up, read only, for a caller with `settings.view`.
 * It says what is in use now. `git`, `definitions` and the `docs` settings (`documentation.root`,
 * `semantic.enabled` and `content`) are read from the files on every request; the other values are
 * the ones the Runtime loaded when it started.
 */
export const SettingsSchema = Type.Object(
  {
    /** The configuration files, relative to the project folder; `local` only when it exists. */
    files: Type.Object(
      {
        project: Type.String({ minLength: 1 }),
        local: Type.Optional(Type.String({ minLength: 1 })),
      },
      { additionalProperties: false },
    ),
    /**
     * The files now differ from what the Runtime loaded at its start in a setting it reads only then,
     * or can no longer be read: the change is used only after a restart.
     */
    restartRequired: Type.Boolean(),
    project: ProjectSettingsSchema,
    git: GitSettingsSchema,
    documentation: DocumentationSettingsSchema,
    definitions: DefinitionSettingsSchema,
    execution: ExecutionSettingsSchema,
    agents: Type.Array(AgentSettingsSchema),
    signIn: SignInSettingsSchema,
    users: UsersSettingsSchema,
    roles: Type.Array(UserRoleSchema),
    server: ServerSettingsSchema,
  },
  { additionalProperties: false },
);
export type Settings = Static<typeof SettingsSchema>;

/**
 * `503`: this Runtime was composed without its configuration files, so there is nothing to show; for
 * the instructions of a role also: the definitions folder cannot be read.
 */
export const SettingsErrorSchema = Type.Object(
  { error: Type.Literal('SETTINGS_UNAVAILABLE'), code: Type.Literal('SETTINGS_UNAVAILABLE') },
  { additionalProperties: false },
);
export type SettingsError = Static<typeof SettingsErrorSchema>;
