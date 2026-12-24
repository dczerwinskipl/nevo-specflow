import { expect, it } from 'vitest';
import { fullSettings } from '../settings.stories-support';
import { companyProviders } from './companyProviders';

it('names the company sign-ins that are on and says which cannot work yet', () => {
  expect(companyProviders(fullSettings.signIn.oidc)).toEqual([
    { name: 'Nevo Microsoft Entra ID', complete: true },
    { name: 'Partner Keycloak', complete: false },
  ]);
});
