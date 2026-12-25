import { SettingsCapabilities } from '@nevo/specflow-contracts/settings';

import type { RuntimeFeature } from '../runtime-feature';
import { settingsEndpoint, type SettingsEndpointOptions } from './endpoint';

/** How the project, its definitions, agents, access and server are set up, read only. */
export function createSettingsFeature(options: SettingsEndpointOptions): RuntimeFeature {
  return {
    authorizationResources: [SettingsCapabilities],
    register(app) {
      app.register(settingsEndpoint, options);
    },
  };
}
