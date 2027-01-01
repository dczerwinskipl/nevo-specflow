import type {
  CheckoutCommitInput,
  CheckoutCommitResult,
  CheckoutGitState,
} from '@nevo/specflow-contracts/documents';
import type { ApiTransport } from '../../../api';
import { branchPath } from './branchRef';

/** The owner's Git of a Specification's checkout (`/api/specs/:specId/git…`, ADR 0029). */
export interface CheckoutGitApi {
  state(specId: string, signal?: AbortSignal): Promise<CheckoutGitState>;
  commit(specId: string, input: CheckoutCommitInput): Promise<CheckoutCommitResult>;
}

export const checkoutGitReadOperation = 'git.state';

export function createRuntimeCheckoutGitApi(transport: ApiTransport): CheckoutGitApi {
  return {
    state: (specId, signal) =>
      transport.get(branchPath(specId, 'git'), { signal, operation: checkoutGitReadOperation }),
    commit: (specId, input) =>
      transport.post(branchPath(specId, 'git', '/commit'), input, { operation: 'git.commit' }),
  };
}
