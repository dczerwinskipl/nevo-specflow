import type {
  BranchPullRequest,
  BranchPullResult,
  BranchPushRequest,
  BranchPushResult,
  BranchRemoteState,
  IntegrationPullRequest,
  IntegrationPullResult,
  RepositoryFetchRequest,
  RepositoryRemoteState,
} from '@nevo/specflow-contracts/specs';
import type { ApiTransport } from '../../../api';

/** The project's Git remote and a Specification's branch against it (ADR 0044). */
export interface BranchRemoteApi {
  /** Reads the refs as of the last fetch; the network is not used. */
  state(specId: string, signal?: AbortSignal): Promise<BranchRemoteState>;
  /** A fetch that failed answers too, with `fetch.failure`. */
  fetch(input: RepositoryFetchRequest): Promise<RepositoryRemoteState>;
  push(specId: string, input: BranchPushRequest): Promise<BranchPushResult>;
  pull(specId: string, input: BranchPullRequest): Promise<BranchPullResult>;
  /** Fast-forwards the project's local integration branch. */
  pullIntegration(input: IntegrationPullRequest): Promise<IntegrationPullResult>;
}

export const branchRemoteReadOperation = 'git.remote';

/** Longer than the Runtime's own limit of each request, so that its answer says what failed. */
const FETCH_TIMEOUT_MS = 90_000;
/** A push fetches, runs the pre-push hook and reads back what the remote has. */
const PUSH_TIMEOUT_MS = 8 * 60_000;
/** A pull fetches and then may update a large checkout. */
const PULL_TIMEOUT_MS = 8 * 60_000;

export function createRuntimeBranchRemoteApi(transport: ApiTransport): BranchRemoteApi {
  const branch = (specId: string) => `/api/specs/${encodeURIComponent(specId)}/branch`;

  return {
    state: (specId, signal) => transport.get(`${branch(specId)}/remote`, { signal }),
    fetch: (input) =>
      transport.post('/api/repository/fetch', input, {
        operation: 'git.fetch',
        timeoutMs: FETCH_TIMEOUT_MS,
      }),
    push: (specId, input) =>
      transport.post(`${branch(specId)}/push`, input, {
        operation: 'git.push',
        timeoutMs: PUSH_TIMEOUT_MS,
      }),
    pull: (specId, input) =>
      transport.post(`${branch(specId)}/pull`, input, {
        operation: 'git.pull',
        timeoutMs: PULL_TIMEOUT_MS,
      }),
    pullIntegration: (input) =>
      transport.post('/api/repository/integration-branch/pull', input, {
        operation: 'git.pull',
        timeoutMs: PULL_TIMEOUT_MS,
      }),
  };
}
