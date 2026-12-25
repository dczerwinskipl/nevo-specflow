import { SettingsCapabilities } from '@nevo/specflow-contracts/settings';

import type { RuntimeFeature } from '../runtime-feature';
import { agentRoleInstructionsEndpoint } from './agent-role-instructions/endpoint';
import { settingsEndpoint, type SettingsEndpointOptions } from './endpoint';
import { settingsFileEndpoint } from './files/endpoint';

/** How the project, its definitions, agents, access and server are set up, read only. */
export function createSettingsFeature(options: SettingsEndpointOptions): RuntimeFeature {
  return {
    authorizationResources: [SettingsCapabilities],
    register(app) {
      app.register(settingsEndpoint, options);
      app.register(settingsFileEndpoint, options);
      app.register(agentRoleInstructionsEndpoint, options);
    },
  };
}
