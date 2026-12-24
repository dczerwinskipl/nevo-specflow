import type { FirstStepNotStarted } from '@nevo/specflow-contracts/workflow';
import type {
  ActionProjection,
  OwnerReturnResult,
  ReturnToStepInput,
  AgentAttemptDependencies,
  WorkflowDependencies,
  WorkflowSubject,
} from '@nevo/specflow-engine';

import type { RuntimeFeature } from '../runtime-feature';
import type { RequestAuthorization } from '../auth';
import type { ProjectIdSource } from '../specs';
import { createEngineWorkflowPort } from './engine-port';
import { withoutSessionCandidates } from './session-candidates';
import type { WorkflowPort } from './port';
import { workflowEndpoint } from './routes';

export interface WorkflowFeatureDependencies {
  /**
   * The Engine's workflow operations, opened per request: over the Project Home (`openWorkflow`) in
   * a project Runtime, over the in-memory state in the demo Runtime.
   */
  readonly openWorkflow?: () => Promise<WorkflowDependencies>;
  /** The agent attempt operations over the Project Home (Retry commit); none in the demo Runtime. */
  readonly openAgentAttempts?: () => Promise<AgentAttemptDependencies>;
  /** Explicit backend (tests). Wins over the Engine. */
  readonly port?: WorkflowPort;
  readonly projectId?: ProjectIdSource;
  /**
   * What only the Runtime knows of the agent option (agent step execution): its reasons and the active agent
   * attempt, added to every projection the actions route serves.
   */
  readonly agentAvailability?: (
    subject: WorkflowSubject,
    projection: ActionProjection,
    authz?: RequestAuthorization,
  ) => Promise<ActionProjection>;
  /**
   * The refused agent start of the first step Create was asked to run (the Specifications feature
   * keeps it): added to a Specification's projection while its run has not started.
   */
  readonly firstStepNotStarted?: (
    specId: string,
    authz?: RequestAuthorization,
  ) => Promise<FirstStepNotStarted | undefined>;
  /**
   * The owner's Return when an agent attempt may be active (D19): recorded on the attempt and its
   * Turn stopped while it may still run, applied now otherwise. Absent: the Engine's return.
   */
  readonly agentReturn?: (
    input: ReturnToStepInput,
    principal: string,
  ) => Promise<OwnerReturnResult>;
}

/**
 * The workflow action routes of Specifications and Tasks. Without a backend a route answers 503
 * `WORKFLOW_UNAVAILABLE`.
 */
export function createWorkflowFeature(
  dependencies: WorkflowFeatureDependencies = {},
): RuntimeFeature {
  return {
    authorizationResources: [],
    register(app) {
      const base =
        dependencies.port ??
        (dependencies.openWorkflow
          ? createEngineWorkflowPort(dependencies.openWorkflow, dependencies.openAgentAttempts)
          : undefined);
      const availability = dependencies.agentAvailability;
      const notStarted = dependencies.firstStepNotStarted;
      const agentReturn = dependencies.agentReturn;
      const decorated = async (
        subject: WorkflowSubject,
        projection: ActionProjection,
        authz?: RequestAuthorization,
      ) => {
        // The last step for every position, the demo included: what only the Runtime reads goes.
        const available = withoutSessionCandidates(
          availability ? await availability(subject, projection, authz) : projection,
        );
        if (!notStarted || subject.kind !== 'specification') {
          return available;
        }

        // Said only before the run started: once a step started, Now shows that instead.
        const refused =
          available.position.kind === 'not-started'
            ? await notStarted(subject.specId, authz).catch(() => undefined)
            : undefined;
        const withRefusal: ActionProjection & { firstStepNotStarted?: FirstStepNotStarted } =
          refused ? { ...available, firstStepNotStarted: refused } : available;

        return withRefusal;
      };

      const port: WorkflowPort | undefined = base
        ? {
            ...base,
            actions: async (subject, authz) =>
              decorated(subject, await base.actions(subject, authz), authz),
            ...(agentReturn ? { return: agentReturn } : {}),
          }
        : base;
      app.register(workflowEndpoint, {
        port,
        projectId: () => dependencies.projectId?.(),
      });
    },
  };
}
