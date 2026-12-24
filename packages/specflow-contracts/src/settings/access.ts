import { Type, type Static } from 'typebox';

import { AuthorizationScopeSchema } from '../authorization/index';
import { closedUnion } from '../documents/vocabulary';
import { settingSchema, SettingsYamlSchema } from './setting';

const closed = { additionalProperties: false } as const;

/**
 * Authentication policy is the project's own: the host can only add its user, accounts and secrets.
 * So `mode` and `passwordEnabled` always come from the project file, which must set both.
 */
export const SignInSettingsSchema = Type.Object(
  {
    mode: settingSchema(closedUnion(['none', 'required'] as const)),
    /**
     * With `none`: whom the Runtime works as (a user id). Absent with `none`: nobody is named, so
     * access control is off and everyone may do everything.
     */
    localUserId: Type.Optional(Type.String({ minLength: 1 })),
    passwordEnabled: settingSchema(Type.Boolean()),
    oidc: Type.Array(
      Type.Object(
        {
          id: Type.String({ minLength: 1 }),
          name: Type.String({ minLength: 1 }),
          enabled: Type.Boolean(),
          issuer: Type.Optional(Type.String()),
          clientId: Type.Optional(Type.String()),
          /** Whether the host has the client secret; never the secret. */
          clientSecretPresent: Type.Boolean(),
        },
        closed,
      ),
    ),
    yaml: SettingsYamlSchema,
  },
  closed,
);

export const SettingsUserSchema = Type.Object(
  {
    id: Type.String({ minLength: 1 }),
    name: Type.String({ minLength: 1 }),
    /** Several assignments add up; an empty scope is the whole project. */
    assignments: Type.Array(
      Type.Object({ role: Type.String({ minLength: 1 }), scope: AuthorizationScopeSchema }, closed),
    ),
    /** Names of the password accounts that sign in as this user. */
    passwordAccounts: Type.Array(Type.String()),
    /** The addresses that sign in as this user, by OIDC provider id. */
    oidcAccounts: Type.Array(
      Type.Object(
        { providerId: Type.String({ minLength: 1 }), email: Type.String({ minLength: 1 }) },
        closed,
      ),
    ),
  },
  closed,
);

export const UsersSettingsSchema = Type.Object(
  { items: Type.Array(SettingsUserSchema), yaml: SettingsYamlSchema },
  closed,
);

/** A role built into SpecFlow with the capabilities the Runtime enforces, in the policy's order. */
export const UserRoleSchema = Type.Object(
  { id: Type.String({ minLength: 1 }), capabilities: Type.Array(Type.String({ minLength: 1 })) },
  closed,
);

export type SignInSettings = Static<typeof SignInSettingsSchema>;
export type SettingsUser = Static<typeof SettingsUserSchema>;
export type UsersSettings = Static<typeof UsersSettingsSchema>;
export type UserRole = Static<typeof UserRoleSchema>;
