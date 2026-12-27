import type {
  ChangeRequestDetails,
  ChangeRequestOverview,
  SpecChangeRequests,
} from '@nevo/specflow-contracts/specs';
import type { ApiTransport } from '../../../api';

/** The pull requests of a Specification's branch, read from the project's Git host (ADR 0046). */
export interface ChangeRequestsApi {
  /** A host that cannot be read answers too, with `failure` and what was read before. */
  list(specId: string, signal?: AbortSignal): Promise<SpecChangeRequests>;
  /** One of them with its checks. */
  details(specId: string, number: number, signal?: AbortSignal): Promise<ChangeRequestDetails>;
  /** The one each active Specification is about, if it has any, in one read of the host. */
  current(signal?: AbortSignal): Promise<ChangeRequestOverview>;
}

export const changeRequestsReadOperation = 'git.change-requests';

export function createRuntimeChangeRequestsApi(transport: ApiTransport): ChangeRequestsApi {
  const path = (specId: string) => `/api/specs/${encodeURIComponent(specId)}/change-requests`;

  return {
    list: (specId, signal) => transport.get(path(specId), { signal }),
    details: (specId, number, signal) => transport.get(`${path(specId)}/${number}`, { signal }),
    current: (signal) => transport.get('/api/change-requests', { signal }),
  };
}
