import { RepositoryCapabilities } from '@nevo/specflow-contracts/documents';
import { openAgentAttempts, type SpecFlowEngine } from '@nevo/specflow-engine';

import type { RuntimeEnvironment } from '../../config/local-environment';
import type { RuntimeFeature } from '../runtime-feature';
import type { ProjectIdSource } from '../specs';
import { repositoryBranchEndpoints } from './branch/endpoints';
import type { RepositoryBranchReads } from './branch/reads';
import { commitChangesEndpoint } from './commit-changes/endpoint';
import { hostingEndpoint } from './hosting/endpoint';
import { createEngineChangeRequestSource, type ChangeRequestSource } from './hosting/source';
import { changeRequestWritesEndpoint } from './hosting/writes/endpoint';
import { commitsMoveEndpoint } from './project/commits-move';
import { projectRepositoryEndpoint } from './project/endpoint';
import { engineProjectReads, type ProjectRepositoryReads } from './project/reads';
import { remoteEndpoint } from './remote/endpoint';
import type { RemoteReads } from './remote/reads';
import { checkoutGitRoutes } from './routes';
import {
  createEngineCheckoutGitSource,
  type CheckoutAgentSource,
  type CheckoutGitSource,
} from './source';
import { worktreeChangesEndpoint } from './worktree-changes/endpoint';

export interface GitFeatureDependencies {
  /**
   * Production: the Engine's checkout Git state, owner's commit and attempt commit changes. Absent:
   * the routes answer 503.
   */
  readonly engine?: SpecFlowEngine;
  /** Who holds a checkout: agent execution's answer, the one the workflow's actions show too. */
  readonly checkoutAgent?: CheckoutAgentSource;
  /** Explicit source (tests). Wins over the Engine. */
  readonly source?: CheckoutGitSource;
  /** Explicit source of the pull requests (the demo, or one that is shared). Wins over the Engine. */
  readonly changeRequests?: ChangeRequestSource;
  /** Explicit reads of the remote (the demo). Win over the Engine. */
  readonly remote?: RemoteReads;
  /** Explicit reads of the whole project (the demo). Win over the Engine. */
  readonly project?: ProjectRepositoryReads;
  /** Explicit reads of a branch by its name (the demo). Win over the Engine. */
  readonly branch?: RepositoryBranchReads;
  readonly projectId?: ProjectIdSource;
  /** Where the token variables of the Git host are looked up (default `process.env`). */
  readonly environment?: RuntimeEnvironment;
}

/**
 * The owner's Git of a Specification's checkout (ADR 0029): the state behind the Repository block,
 * the commit of chosen files, the changes of a commit and of the uncommitted files (ADR 0039, which
 * owns `repository.view` and `repository.view-worktree`), the project's remote (ADR 0044) and the
 * pull requests on its host (ADR 0046). Without an Engine the routes are unavailable; the demo
 * Runtime brings sources of its own for the ones it can answer.
 */
export function createGitFeature(dependencies: GitFeatureDependencies = {}): RuntimeFeature {
  return {
    authorizationResources: [RepositoryCapabilities],
    register(app) {
      const { engine } = dependencies;
      const source =
        dependencies.source ??
        (engine
          ? createEngineCheckoutGitSource(
              engine,
              () => openAgentAttempts(engine),
              dependencies.checkoutAgent,
            )
          : undefined);
      const projectId: ProjectIdSource = () =>
        dependencies.projectId?.() ?? dependencies.engine?.context.project.projectId;
      app.register(checkoutGitRoutes, { ...(source ? { source } : {}), projectId });
      app.register(commitChangesEndpoint, { ...(source ? { source } : {}), projectId });
      app.register(worktreeChangesEndpoint, { ...(source ? { source } : {}), projectId });
      const changeRequests =
        dependencies.changeRequests ??
        (engine ? createEngineChangeRequestSource(engine, dependencies.environment) : undefined);
      app.register(remoteEndpoint, {
        ...(engine ? { engine } : {}),
        ...(dependencies.remote ? { reads: dependencies.remote } : {}),
        ...(changeRequests ? { source: changeRequests } : {}),
        projectId,
      });
      app.register(hostingEndpoint, {
        ...(changeRequests ? { source: changeRequests } : {}),
        projectId,
      });
      const project = dependencies.project ?? (engine ? engineProjectReads(engine) : undefined);
      app.register(projectRepositoryEndpoint, {
        ...(project ? { reads: project } : {}),
        ...(changeRequests ? { source: changeRequests } : {}),
        projectId,
      });
      app.register(commitsMoveEndpoint, {
        ...(engine ? { engine } : {}),
        ...(project ? { reads: project } : {}),
        projectId,
      });
      app.register(repositoryBranchEndpoints, {
        ...(engine ? { engine } : {}),
        ...(dependencies.branch ? { reads: dependencies.branch } : {}),
        ...(changeRequests?.named ? { host: changeRequests.named } : {}),
        projectId,
      });
      app.register(changeRequestWritesEndpoint, {
        ...(engine ? { engine } : {}),
        ...(changeRequests ? { source: changeRequests } : {}),
        projectId,
      });
    },
  };
}
