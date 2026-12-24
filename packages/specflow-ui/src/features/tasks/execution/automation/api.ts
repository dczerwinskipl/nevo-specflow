import type { SpecCapabilities } from '@nevo/specflow-contracts/specs';
import type {
  CapabilityDiscoveryRequest,
  CapabilityDiscoveryResponseFor,
} from '@nevo/specflow-contracts/authorization/capability-discovery';
import type {
  Automation,
  AutomationOptions,
  SetAutomationRequest,
} from '@nevo/specflow-contracts/automation';
import type { ApiTransport } from '../../../../api';

/** Port of automation of a Specification (`/api/specs/:specId/automation`). */
export interface AutomationApi {
  /** Its state as the Runtime last looked at it; 503 where there is no automation (the demo). */
  state(specId: string, signal?: AbortSignal): Promise<Automation>;
  /** Which Tasks it could do. */
  options(specId: string, signal?: AbortSignal): Promise<AutomationOptions>;
  /** Switch on, continue, change the Tasks, pause or switch off. */
  set(specId: string, input: SetAutomationRequest): Promise<Automation>;
  /**
   * Whether the caller may change it (`spec.manage`). The UI does not know the project's id, so a
   * right granted for the project only reads as none here; the change itself judges the full scope.
   */
  mayChange(specId: string, signal?: AbortSignal): Promise<boolean>;
}

const isAutomation = (data: unknown) =>
  typeof data === 'object' && data !== null && 'revision' in data && 'state' in data;

export function createRuntimeAutomationApi(transport: ApiTransport): AutomationApi {
  const base = (specId: string) => `/api/specs/${encodeURIComponent(specId)}/automation`;

  return {
    state: (specId, signal) =>
      transport.get(base(specId), { signal, operation: 'automation.state', isValid: isAutomation }),
    options: (specId, signal) =>
      transport.get(`${base(specId)}/options`, { signal, operation: 'automation.options' }),
    set: (specId, input) => transport.put(base(specId), input, { operation: 'automation.set' }),
    mayChange: async (specId, signal) => {
      const request: CapabilityDiscoveryRequest = { resource: { name: 'spec', scope: { specId } } };
      const { capabilities } = await transport.post<
        CapabilityDiscoveryResponseFor<typeof SpecCapabilities>
      >('/api/authorization/capabilities', request, { signal, operation: 'automation.rights' });

      return capabilities.manage;
    },
  };
}
