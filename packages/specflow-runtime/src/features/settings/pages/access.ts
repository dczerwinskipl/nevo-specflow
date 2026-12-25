import type {
  SettingsUser,
  SignInSettings,
  UsersSettings,
} from '@nevo/specflow-contracts/settings';

import type { LoadedRuntimeConfig } from '../../../config/types';
import { settingOf } from '../preview/setting';
import { yamlPreview, type PreviewShapes } from '../preview/yaml-preview';

const SIGN_IN_SHAPE: PreviewShapes = {
  runtime: {
    server: 'elsewhere',
    authorization: 'elsewhere',
    authentication: {
      mode: 'text',
      localUserId: 'text',
      users: 'elsewhere',
      providers: {
        password: { enabled: 'text', accounts: 'elsewhere' },
        oidc: {
          instances: {
            '*': {
              name: 'text',
              enabled: 'text',
              issuer: 'address',
              clientId: 'text',
              clientSecret: 'secret',
              allowedEmails: 'elsewhere',
            },
          },
        },
      },
    },
  },
};

const USERS_SHAPE: PreviewShapes = {
  runtime: {
    server: 'elsewhere',
    authorization: { assignments: [{ userId: 'text', role: 'text', scope: { '*': 'text' } }] },
    authentication: {
      mode: 'elsewhere',
      localUserId: 'elsewhere',
      users: { '*': { name: 'text' } },
      providers: {
        password: {
          enabled: 'elsewhere',
          accounts: { '*': { userId: 'text', passwordHash: 'secret' } },
        },
        oidc: {
          instances: {
            '*': {
              name: 'elsewhere',
              enabled: 'elsewhere',
              issuer: 'elsewhere',
              clientId: 'elsewhere',
              clientSecret: 'elsewhere',
              allowedEmails: { '*': 'text' },
            },
          },
        },
      },
    },
  },
};

export function signInSettings({ config, documents }: LoadedRuntimeConfig): SignInSettings {
  const { mode, localUserId, providers } = config.authentication;
  const setting = <T>(key: string, value: T) =>
    settingOf({ documents, path: `runtime.authentication.${key}`, value });

  return {
    mode: setting('mode', mode),
    ...(localUserId === undefined ? {} : { localUserId }),
    passwordEnabled: setting('providers.password.enabled', providers.password.enabled),
    oidc: Object.entries(providers.oidc.instances).map(([id, provider]) => ({
      id,
      name: provider.name,
      enabled: provider.enabled,
      ...(provider.issuer === undefined ? {} : { issuer: provider.issuer }),
      ...(provider.clientId === undefined ? {} : { clientId: provider.clientId }),
      clientSecretPresent: provider.clientSecret !== undefined,
    })),
    yaml: yamlPreview(documents, SIGN_IN_SHAPE),
  };
}

export function usersSettings({ config, documents }: LoadedRuntimeConfig): UsersSettings {
  const { users, providers } = config.authentication;
  const assignments = config.authorization?.assignments ?? [];

  return {
    items: Object.entries(users).map(([id, user]): SettingsUser => ({
      id,
      name: user.name,
      assignments: assignments
        .filter((assignment) => assignment.userId === id)
        .map(({ role, scope }) => ({ role, scope })),
      passwordAccounts: Object.entries(providers.password.accounts)
        .filter(([, account]) => account.userId === id)
        .map(([username]) => username),
      oidcAccounts: Object.entries(providers.oidc.instances).flatMap(([providerId, provider]) =>
        Object.entries(provider.allowedEmails)
          .filter(([, userId]) => userId === id)
          .map(([email]) => ({ providerId, email })),
      ),
    })),
    yaml: yamlPreview(documents, USERS_SHAPE),
  };
}
