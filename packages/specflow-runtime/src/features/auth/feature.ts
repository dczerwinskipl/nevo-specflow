import type { CapabilityId, ResourceDefinition } from '@nevo/authorization';
import type { FastifyInstance, RawServerBase } from 'fastify';

import {
  enabledOidcProviders,
  type RuntimeAuthenticationConfig,
} from './authentication/configuration/model';
import { authCookieNames, authCookieOptions } from './authentication/http/cookies';
import { createOidcClient, type OidcClient } from './authentication/oidc-login/client';
import { oidcLoginEndpoint } from './authentication/oidc-login/endpoint';
import {
  InMemoryPasswordAccountThrottle,
  type PasswordAccountThrottle,
} from './authentication/password-login/account-throttle';
import { passwordLoginEndpoint } from './authentication/password-login/endpoint';
import { sessionEndpoint } from './authentication/session/endpoint';
import type { AuthenticationStore } from './authentication/store';
import { InMemoryAuthenticationStore } from './authentication/store/in-memory-store';
import type { AuthenticationStorePolicyOverrides } from './authentication/store/policy';
import { capabilityDiscoveryEndpoint } from './authorization/capability-discovery/endpoint';
import type { RuntimeAuthorizationConfig } from './authorization/configuration/model';
import { createRuntimeAuthorization } from './authorization/create-authorization';
import { registerAuthorizationRequestContext } from './authorization/request-context';
import {
  TRUSTED_LOCAL_SUBJECT,
  createRequestAuthorization,
  type RequestAuthorization,
} from './authorization/request-authorization';
import type { SpecFlowRoleId } from './authorization/roles';

export interface AuthFeatureDependencies {
  readonly store?: AuthenticationStore;
  readonly oidcClients?: Readonly<Record<string, OidcClient>>;
  readonly passwordAccountThrottle?: PasswordAccountThrottle;
  readonly inMemoryStorePolicy?: AuthenticationStorePolicyOverrides;
}

export interface CreateAuthFeatureOptions {
  readonly authentication: RuntimeAuthenticationConfig;
  readonly authorization?: RuntimeAuthorizationConfig;
  readonly authorizationResources: readonly ResourceDefinition[];
  readonly roles: Readonly<Record<SpecFlowRoleId, readonly CapabilityId[]>>;
  readonly publicOrigin?: string;
  readonly serverPort: number;
  readonly secureCookies: boolean;
  readonly dependencies?: AuthFeatureDependencies;
}

export interface AuthFeature {
  register<RawServer extends RawServerBase>(app: FastifyInstance<RawServer>): void | Promise<void>;
  /**
   * The authorization of a principal stored with background work (`readContext().subject` of the
   * request that started it), resolved against the current policy: work resumed without a request
   * (a Create rerun at startup) is checked again. The trusted local identity (work started without a
   * local user, or by the CLI) is the local user when one is configured. Undefined for a subject it
   * cannot read, and for the trusted local identity once people have to sign in: it would keep every
   * right.
   */
  authorizePrincipal(principal: string): RequestAuthorization | undefined;
}

export function createAuthFeature(options: CreateAuthFeatureOptions): AuthFeature {
  const dependencies = options.dependencies;

  if (dependencies?.store && dependencies.inMemoryStorePolicy) {
    throw new Error(
      'AuthFeatureDependencies.inMemoryStorePolicy cannot be supplied with a custom AuthenticationStore.',
    );
  }

  const store =
    dependencies?.store ?? new InMemoryAuthenticationStore(dependencies?.inMemoryStorePolicy);
  const cookieNames = authCookieNames(options.serverPort);
  const cookieOptions = authCookieOptions(options.secureCookies);
  const authorization = createRuntimeAuthorization({
    config: options.authorization ?? { assignments: [] },
    resources: options.authorizationResources,
    roles: options.roles,
  });
  const passwordAccountThrottle =
    dependencies?.passwordAccountThrottle ?? new InMemoryPasswordAccountThrottle();

  return {
    authorizePrincipal(principal) {
      if (principal === TRUSTED_LOCAL_SUBJECT) {
        const { mode, localUserId: id } = options.authentication;
        if (mode !== 'none') {
          return undefined;
        }

        return createRequestAuthorization(
          id ? { mode: 'subject', subject: { kind: 'user', id } } : { mode: 'disabled' },
          authorization,
        );
      }

      try {
        const subject = JSON.parse(principal) as { kind?: unknown; id?: unknown };

        return subject.kind === 'user' && typeof subject.id === 'string'
          ? createRequestAuthorization(
              { mode: 'subject', subject: { kind: 'user', id: subject.id } },
              authorization,
            )
          : undefined;
      } catch {
        return undefined;
      }
    },
    register(app) {
      registerAuthorizationRequestContext(app, {
        authentication: options.authentication,
        authorization,
        store,
        cookieNames,
      });

      app.register(sessionEndpoint, {
        authentication: options.authentication,
        store,
        cookieNames,
        cookieOptions,
      });

      app.register(capabilityDiscoveryEndpoint, {
        authorizationResources: options.authorizationResources,
      });

      if (options.authentication.providers.password.enabled) {
        app.register(passwordLoginEndpoint, {
          authentication: options.authentication,
          store,
          accountThrottle: passwordAccountThrottle,
          cookieNames,
          cookieOptions,
        });
      }

      const oidcProviders = enabledOidcProviders(options.authentication);
      if (oidcProviders.length > 0 && !options.publicOrigin) {
        throw new Error('OIDC is enabled but Runtime publicOrigin is missing after validation.');
      }

      for (const [providerId, provider] of oidcProviders) {
        app.register(oidcLoginEndpoint, {
          prefix: `/api/auth/oidc/${providerId}`,
          providerId,
          provider,
          store,
          oidc: dependencies?.oidcClients?.[providerId] ?? createOidcClient(provider),
          publicOrigin: options.publicOrigin!,
          cookieNames,
          cookieOptions,
        });
      }
    },
  };
}
