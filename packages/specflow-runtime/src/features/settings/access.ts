import { SettingsCapabilities, type SettingsError } from '@nevo/specflow-contracts/settings';

import { requireCapability } from '../auth';

/**
 * Who may read anything of Settings. The answers cover the whole server (users, sign-in, host), so a
 * grant limited to one project does not open them.
 */
export const requireSettingsView = requireCapability({
  resource: SettingsCapabilities,
  capability: SettingsCapabilities.capabilities.View,
  scope: () => ({}),
});

export const SETTINGS_UNAVAILABLE: SettingsError = {
  error: 'SETTINGS_UNAVAILABLE',
  code: 'SETTINGS_UNAVAILABLE',
};
