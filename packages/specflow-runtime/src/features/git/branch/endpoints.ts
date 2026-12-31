import { RepositoryCapabilities } from '@nevo/specflow-contracts/documents';
import type { SpecFlowEngine } from '@nevo/specflow-engine';
import type { FastifyPluginCallback } from 'fastify';

import { requireCapability } from '../../auth';
import type { ProjectIdSource } from '../../specs';
import { createMergedChanges } from '../hosting/merged-changes';
import type { BranchesOnHost, NamedBranch } from '../hosting/source';
import { branchChangeRequestsEndpoint } from './change-requests-endpoint';
import { branchFilesEndpoint } from './files-endpoint';
import type { RepositoryBranchOptions } from './options';
import { engineRepositoryBranchReads, type RepositoryBranchReads } from './reads';
import { branchStateEndpoint } from './state-endpoint';

/**
 * The reads of one branch of the repository by its name, whoever made it: the same answers as those of a
 * Specification's branch, without what they say of the Specifications of a checkout. It only reads.
 * Without an Engine and explicit reads the routes answer 503.
 */
export const repositoryBranchEndpoints: FastifyPluginCallback<{
  readonly engine?: SpecFlowEngine;
  /** Explicit reads (the demo). Win over the Engine's. */
  readonly reads?: RepositoryBranchReads;
  readonly host?: BranchesOnHost<NamedBranch>;
  readonly projectId: ProjectIdSource;
}> = (app, { engine, host, projectId, reads: explicit }, done) => {
  const reads =
    explicit ?? (engine && host && engineRepositoryBranchReads(engine, createMergedChanges(host)));
  const options: RepositoryBranchOptions = {
    ...(reads ? { reads } : {}),
    projectId,
    view: requireCapability({
      resource: RepositoryCapabilities,
      capability: RepositoryCapabilities.capabilities.View,
      scope: (): Readonly<Record<string, string>> => {
        const project = projectId();

        return project === undefined ? {} : { projectId: project };
      },
    }),
  };
  app.register(branchStateEndpoint, options);
  app.register(branchFilesEndpoint, options);
  app.register(branchChangeRequestsEndpoint, { ...options, ...(host ? { host } : {}) });
  done();
};
