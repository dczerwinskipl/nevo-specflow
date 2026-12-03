import { openAgentAttempts, type SpecFlowEngine } from '@nevo/specflow-engine';

import type { RuntimeFeature } from '../runtime-feature';
import type { ProjectIdSource } from '../specs';
import { checkoutGitRoutes } from './routes';
import { createEngineCheckoutGitSource, type CheckoutGitSource } from './source';

export interface GitFeatureDependencies {
  /** Production: the Engine's checkout Git state and owner's commit. Absent: the routes answer 503. */
  readonly engine?: SpecFlowEngine;
  /** Explicit source (tests). Wins over the Engine. */
  readonly source?: CheckoutGitSource;
  readonly projectId?: ProjectIdSource;
}

/**
 * The owner's Git of a Specification's checkout (ADR 0029): the state behind the Repository block
 * and the commit of chosen files. The demo Runtime has no checkout: without an Engine the routes are
 * unavailable, and the Repository block stays hidden.
 */
export function createGitFeature(dependencies: GitFeatureDependencies = {}): RuntimeFeature {
  return {
    authorizationResources: [],
    register(app) {
      const { engine } = dependencies;
      const source =
        dependencies.source ??
        (engine
          ? createEngineCheckoutGitSource(engine, () => openAgentAttempts(engine))
          : undefined);
      const projectId: ProjectIdSource = () =>
        dependencies.projectId?.() ?? dependencies.engine?.context.project.projectId;
      app.register(checkoutGitRoutes, { ...(source ? { source } : {}), projectId });
    },
  };
}
