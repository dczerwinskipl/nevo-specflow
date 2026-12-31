import type { CapabilityDiscoveryResponseFor } from '@nevo/specflow-contracts/authorization/capability-discovery';
import type { RepositoryCapabilities } from '@nevo/specflow-contracts/documents';
import type {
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
  /** What the user may do with the repository (`POST /api/authorization/capabilities`). */
  access(signal?: AbortSignal): Promise<RepositoryAccess>;
}

export const projectRepositoryReadOperation = 'git.project';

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
