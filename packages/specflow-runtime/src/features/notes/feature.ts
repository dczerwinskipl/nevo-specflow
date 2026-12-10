import type { WorkflowDependencies } from '@nevo/specflow-engine';

import type { RuntimeFeature } from '../runtime-feature';
import type { ProjectIdSource } from '../specs';
import { createEngineAgentNotesPort, type AgentNotesPort } from './port';
import { agentNotesEndpoint } from './routes';

export interface AgentNotesFeatureDependencies {
  /**
   * The Engine's workflow operations, opened per request: over the Project Home in a project Runtime,
   * over the in-memory state in the demo Runtime.
   */
  readonly openWorkflow?: () => Promise<WorkflowDependencies>;
  /** Explicit backend (tests). Wins over the Engine. */
  readonly port?: AgentNotesPort;
  readonly projectId?: ProjectIdSource;
}

/** The read routes of agent notes (ADR 0031). Without a backend a route answers 503. */
export function createAgentNotesFeature(
  dependencies: AgentNotesFeatureDependencies = {},
): RuntimeFeature {
  return {
    authorizationResources: [],
    register(app) {
      const port =
        dependencies.port ??
        (dependencies.openWorkflow
          ? createEngineAgentNotesPort(dependencies.openWorkflow)
          : undefined);
      app.register(agentNotesEndpoint, {
        ...(port ? { port } : {}),
        ...(dependencies.projectId ? { projectId: dependencies.projectId } : {}),
      });
    },
  };
}
