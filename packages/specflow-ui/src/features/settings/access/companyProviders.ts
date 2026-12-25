import type { SignInSettings } from '@nevo/specflow-contracts/settings';

type Provider = SignInSettings['oidc'][number];

/** The company sign-ins that are on, and whether each has all it needs to work. */
export function companyProviders(
  providers: readonly Provider[],
): readonly { readonly name: string; readonly complete: boolean }[] {
  return providers
    .filter(({ enabled }) => enabled)
    .map(({ name, issuer, clientId, clientSecretPresent }) => ({
      name,
      complete: issuer !== undefined && clientId !== undefined && clientSecretPresent,
    }));
}
