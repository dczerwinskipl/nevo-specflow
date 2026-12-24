import type { CapabilityDiscoveryResponseFor } from '@nevo/specflow-contracts/authorization/capability-discovery';
import type { Settings, SettingsCapabilities } from '@nevo/specflow-contracts/settings';
import type { ApiTransport } from '../../../api';

type SettingsAccess = CapabilityDiscoveryResponseFor<typeof SettingsCapabilities>['capabilities'];

/** How this SpecFlow is set up, and whether the signed-in user may see it. */
export interface SettingsApi {
  /** `GET /api/settings`; refused (`forbidden`) without `settings.view`. */
  read(signal?: AbortSignal): Promise<Settings>;
  /** What the user may do with Settings (`POST /api/authorization/capabilities`). */
  access(signal?: AbortSignal): Promise<SettingsAccess>;
}

export const settingsReadOperation = 'settings.read';

export function createRuntimeSettingsApi(transport: ApiTransport): SettingsApi {
  return {
    read: (signal) => transport.get('/api/settings', { signal }),
    access: async (signal) => {
      const { capabilities } = await transport.post<
        CapabilityDiscoveryResponseFor<typeof SettingsCapabilities>
      >(
        '/api/authorization/capabilities',
        { resource: { name: 'settings' } },
        { signal, operation: 'settings.access' },
      );

      return capabilities;
    },
  };
}
