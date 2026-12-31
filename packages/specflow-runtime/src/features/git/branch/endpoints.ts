import type { SpecFlowEngine } from '@nevo/specflow-engine';
import type { FastifyPluginCallback } from 'fastify';

import type { ProjectIdSource } from '../../specs';
import { createMergedChanges } from '../hosting/merged-changes';
import type { NamedBranchWrites } from '../hosting/source';
import { branchChangeRequestWritesEndpoint } from './change-request-writes-endpoint';
import { branchChangeRequestsEndpoint } from './change-requests-endpoint';
import { branchFilesEndpoint } from './files-endpoint';
import type { BranchWriteOptions } from './options';
import { engineRepositoryBranchReads, type RepositoryBranchReads } from './reads';
import { branchRights } from './rights';
import { branchStateEndpoint } from './state-endpoint';
import { branchTransferEndpoint } from './transfer-endpoint';

/**
 * One branch of the repository by its name, whoever made it: the same answers and operations as those of a
 * Specification's branch, without what they say of the Specifications of a checkout. A branch that belongs
 * to a Specification is only read here. Without an Engine and explicit reads the routes answer 503.
 */
export const repositoryBranchEndpoints: FastifyPluginCallback<{
  readonly engine?: SpecFlowEngine;
  /** Explicit reads (the demo). Win over the Engine's. */
  readonly reads?: RepositoryBranchReads;
  readonly host?: NamedBranchWrites;
  readonly projectId: ProjectIdSource;
}> = (app, { engine, host, projectId, reads: explicit }, done) => {
  const writes = engine && host && { engine, host, merged: createMergedChanges(host) };
  const reads = explicit ?? (writes && engineRepositoryBranchReads(writes.engine, writes.merged));
  const options: BranchWriteOptions = {
    ...(reads ? { reads } : {}),
    ...(writes ? { writes } : {}),
    projectId,
    rights: branchRights(projectId),
  };
  app.register(branchStateEndpoint, options);
  app.register(branchFilesEndpoint, options);
  app.register(branchTransferEndpoint, options);
  app.register(branchChangeRequestsEndpoint, { ...options, ...(host ? { host } : {}) });
  app.register(branchChangeRequestWritesEndpoint, options);
  done();
};
