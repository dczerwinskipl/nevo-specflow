import type { requireCapability } from '../../auth';
import type { ProjectIdSource } from '../../specs';
import type { RepositoryBranchReads } from './reads';

export const REPOSITORY_BRANCH = '/api/repository/branch';

/** What the routes of a branch by its name share. */
export interface RepositoryBranchOptions {
  /** Absent: the routes answer 503. */
  readonly reads?: RepositoryBranchReads;
  readonly projectId: ProjectIdSource;
  /** What each of them asks for first: `repository.view` at the project, never at a narrower scope. */
  readonly view: ReturnType<typeof requireCapability>;
}
