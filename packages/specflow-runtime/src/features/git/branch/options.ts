import type { SpecFlowEngine } from '@nevo/specflow-engine';

import type { ProjectIdSource } from '../../specs';
import type { MergedChanges } from '../hosting/merged-changes';
import type { NamedBranch, NamedBranchWrites } from '../hosting/source';
import type { RepositoryBranchReads } from './reads';
import type { branchRights } from './rights';

export const REPOSITORY_BRANCH = '/api/repository/branch';

/** What the routes of a branch by its name share. */
export interface RepositoryBranchOptions {
  /** Absent: the routes that read Git answer 503. */
  readonly reads?: RepositoryBranchReads;
  readonly projectId: ProjectIdSource;
  readonly rights: ReturnType<typeof branchRights>;
}

/** What the ones that write to it, or to its pull requests, need as well. */
export interface BranchWriteOptions extends RepositoryBranchOptions {
  /** Absent with the demo: they answer 503. */
  readonly writes?: {
    readonly engine: SpecFlowEngine;
    readonly host: NamedBranchWrites;
    readonly merged: MergedChanges<NamedBranch>;
  };
}
