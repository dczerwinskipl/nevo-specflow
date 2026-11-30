import type {
  CheckoutCommitInput,
  CheckoutCommitResult,
  CheckoutGitState,
} from '@nevo/specflow-contracts/documents';
import type { ApiTransport } from '../../../api';

/** The owner's Git of a Specification's checkout (`/api/specs/:specId/git…`, ADR 0028). */
export interface CheckoutGitApi {
  state(specId: string, signal?: AbortSignal): Promise<CheckoutGitState>;
  commit(specId: string, input: CheckoutCommitInput): Promise<CheckoutCommitResult>;
}

export const checkoutGitReadOperation = 'git.state';

export function createRuntimeCheckoutGitApi(transport: ApiTransport): CheckoutGitApi {
  const base = (specId: string) => `/api/specs/${encodeURIComponent(specId)}/git`;

  return {
    state: (specId, signal) =>
      transport.get(base(specId), { signal, operation: checkoutGitReadOperation }),
    commit: (specId, input) =>
      transport.post(`${base(specId)}/commit`, input, { operation: 'git.commit' }),
  };
}
