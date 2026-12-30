import { SpecCapabilities } from '@nevo/specflow-contracts/specs';
import { expect, it } from 'vitest';

import { noAuthConfig, passwordConfig } from '../../../test/auth/support/config';
import type { RuntimeAuthenticationConfig } from './authentication/configuration/model';
import { createAuthFeature } from './feature';

const { Manage } = SpecCapabilities.capabilities;
const mayManage = (authentication: RuntimeAuthenticationConfig, principal: string) =>
  createAuthFeature({
    authentication,
    authorization: {
      assignments: [{ userId: 'demo-user', role: 'admin', scope: {} }],
    },
    authorizationResources: [SpecCapabilities],
    roles: { viewer: [], developer: [], admin: [Manage] },
    serverPort: 4318,
    secureCookies: false,
  })
    .authorizePrincipal(principal)
    ?.can({ resource: SpecCapabilities, capability: Manage, scope: {} });
const local = noAuthConfig().authentication;
const { localUserId: _local, ...none } = local;
const required = passwordConfig().authentication;
const LOCAL = 'trusted-local';
const USER = JSON.stringify({ kind: 'user', id: 'demo-user' });

it.each([
  ['nobody has to sign in', none, LOCAL, true],
  ['the local identity is the configured local user', local, LOCAL, true],
  [
    'who has only the rights of that user',
    { ...local, localUserId: 'somebody-else' },
    LOCAL,
    false,
  ],
  ['signing in is required', required, LOCAL, undefined],
  ['a signed-in user', required, USER, true],
  ['the configured local user', local, USER, true],
])(
  'a stored principal has its current rights: %s',
  (_name, authentication, principal, expected) => {
    expect(mayManage(authentication, principal)).toBe(expected);
  },
);
