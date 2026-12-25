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
  };
}
