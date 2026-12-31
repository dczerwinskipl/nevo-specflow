import type { CapabilityDiscoveryResponseFor } from '@nevo/specflow-contracts/authorization/capability-discovery';
import type { RepositoryCapabilities } from '@nevo/specflow-contracts/documents';
import type {
  CommitsMovePreview,
  CommitsMoveRequest,
  CommitsMoveResult,
  ProjectChangeRequests,
  ProjectRepository,
  RepositoryBranchWorktree,
} from '@nevo/specflow-contracts/specs';
import type { ApiTransport } from '../../../api';
import { branchPath, type NamedBranch } from './branchRef';

type RepositoryAccess = CapabilityDiscoveryResponseFor<
  typeof RepositoryCapabilities
>['capabilities'];

/** The Repository of the whole project: what Git knows here, and what its Git host knows. */
export interface ProjectRepositoryApi {
  /** All branches and the integration branch, as of the last fetch; the network is not used. */
  repository(signal?: AbortSignal): Promise<ProjectRepository>;
  /** A host that cannot be read answers too, with `failure` and what was read before. */
  changeRequests(signal?: AbortSignal): Promise<ProjectChangeRequests>;
  /** Where one branch is checked out, and how many files are not committed there. */
  checkout(branch: NamedBranch, signal?: AbortSignal): Promise<RepositoryBranchWorktree>;
  /** What moving the unpushed commits of the integration branch would do; the network is not used. */
  commitsMove(signal?: AbortSignal): Promise<CommitsMovePreview>;
  /** The same request again is safe: it finishes the move, or says that it was made. */
  moveCommits(request: CommitsMoveRequest): Promise<CommitsMoveResult>;
  /** What the user may do with the repository (`POST /api/authorization/capabilities`). */
  access(signal?: AbortSignal): Promise<RepositoryAccess>;
}

export const projectRepositoryReadOperation = 'git.project';

const COMMITS_MOVE = '/api/repository/integration-branch/commits-move';
/** It fetches first, and then may update a large checkout. */
const MOVE_TIMEOUT_MS = 8 * 60_000;

export function createRuntimeProjectRepositoryApi(transport: ApiTransport): ProjectRepositoryApi {
  return {
    repository: (signal) => transport.get('/api/repository', { signal }),
    changeRequests: (signal) =>
      transport.get('/api/repository/change-requests', {
        signal,
        operation: 'git.project.change-requests',
      }),
    checkout: (branch, signal) =>
      transport.get(branchPath(branch, 'git', '/worktree'), {
        signal,
        operation: 'git.project.checkout',
      }),
    commitsMove: (signal) =>
      transport.get(COMMITS_MOVE, { signal, operation: 'git.project.commits-move' }),
    moveCommits: (request) =>
      transport.post(COMMITS_MOVE, request, {
        operation: 'git.project.move-commits',
        timeoutMs: MOVE_TIMEOUT_MS,
      }),
    access: async (signal) => {
      const { capabilities } = await transport.post<
        CapabilityDiscoveryResponseFor<typeof RepositoryCapabilities>
      >(
        '/api/authorization/capabilities',
        { resource: { name: 'repository' } },
        { signal, operation: 'git.project.access' },
      );

      return capabilities;
    },
  };
}
