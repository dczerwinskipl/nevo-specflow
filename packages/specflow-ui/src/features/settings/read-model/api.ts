import type { CapabilityDiscoveryResponseFor } from '@nevo/specflow-contracts/authorization/capability-discovery';
import type {
  AgentRoleInstructions,
  Settings,
  SettingsCapabilities,
} from '@nevo/specflow-contracts/settings';
import type { WorkspaceFileContent } from '@nevo/specflow-contracts/workspaces';
import type { ApiTransport } from '../../../api';

type SettingsAccess = CapabilityDiscoveryResponseFor<typeof SettingsCapabilities>['capabilities'];

/** How this SpecFlow is set up, and whether the signed-in user may see it. */
export interface SettingsApi {
  /** `GET /api/settings`; refused (`forbidden`) without `settings.view`. */
  read(signal?: AbortSignal): Promise<Settings>;
  /** What an agent in a role is told to follow (`GET .../agent-roles/{roleId}/instructions`). */
  roleInstructions(roleId: string, signal?: AbortSignal): Promise<AgentRoleInstructions>;
  /** A Markdown file of the main project folder (`GET /api/settings/file`). */
  file(path: string, signal?: AbortSignal): Promise<WorkspaceFileContent>;
  /** What the user may do with Settings (`POST /api/authorization/capabilities`). */
  access(signal?: AbortSignal): Promise<SettingsAccess>;
}

export const settingsReadOperation = 'settings.read';

export function createRuntimeSettingsApi(transport: ApiTransport): SettingsApi {
  return {
    read: (signal) => transport.get('/api/settings', { signal }),
    roleInstructions: (roleId, signal) =>
      transport.get(`/api/settings/agent-roles/${encodeURIComponent(roleId)}/instructions`, {
        signal,
        operation: 'settings.roleInstructions',
      }),
    file: (path, signal) =>
      transport.get('/api/settings/file', {
        params: { path },
        signal,
        operation: 'settings.file',
      }),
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
