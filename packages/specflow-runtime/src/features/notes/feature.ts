import type { CommitInfo } from '@nevo/specflow-contracts/documents';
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
  /**
   * The commit state of an owner change's document operation (its id is the event id), or `undefined`
   * when none is recorded (Git off, the demo Runtime).
   */
  readonly operationCommit?: (
    specId: string,
    operationId: string,
  ) => Promise<CommitInfo | undefined>;
  /** Explicit backend (tests). Wins over the Engine. */
  readonly port?: AgentNotesPort;
  readonly projectId?: ProjectIdSource;
}

/** The routes of agent notes (ADR 0031, 0032). Without a backend a route answers 503. */
export function createAgentNotesFeature(
  dependencies: AgentNotesFeatureDependencies = {},
): RuntimeFeature {
  return {
    authorizationResources: [],
    register(app) {
      const port =
        dependencies.port ??
        (dependencies.openWorkflow
          ? createEngineAgentNotesPort(dependencies.openWorkflow, dependencies.operationCommit)
          : undefined);
      app.register(agentNotesEndpoint, {
        ...(port ? { port } : {}),
        ...(dependencies.projectId ? { projectId: dependencies.projectId } : {}),
      });
    },
  };
}
