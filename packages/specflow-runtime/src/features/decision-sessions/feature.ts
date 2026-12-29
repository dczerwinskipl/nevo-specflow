import { join } from 'node:path';

import type { AutomationState } from '@nevo/specflow-contracts/automation';
import {
  assertDecisionInForce,
  commitDecisionTurn,
  readAgentNoteForRead,
  type DecisionAutomation,
  ProjectControlLockError,
  type SpecFlowEngine,
  type WorkflowDependencies,
} from '@nevo/specflow-engine';
import type { FastifyBaseLogger } from 'fastify';

import type { RuntimeFeature } from '../runtime-feature';
import type { AgentStepExecution } from '../agent-execution';
import type { SessionWebAccess } from '../sessions';
import type { ProjectIdSource } from '../specs';
import { commitsMade } from './commits';
import { decisionSessionsEndpoint } from './endpoint';
import { createRoleOfSession, createWebAccess } from './roles';
import {
  createDecisionSessions,
  type DecisionSessions,
  type DecisionSessionsDependencies,
} from './sessions';
import { DECISION_SESSIONS_RELATIVE_DIR, createDecisionStartStore } from './store';
import { createDecisionTurnCommit } from './turn-commit';

export interface DecisionSessionsFeatureOptions extends Omit<
  DecisionSessionsDependencies,
  'store' | 'readNote' | 'inForce' | 'commitsMade' | 'agents' | 'roleOfSession'
> {
  readonly agents: DecisionSessionsDependencies['agents'] &
    Pick<AgentStepExecution, 'archetypeWebAccess'>;
  /** The archetype of the latest step attempt of a Session; `undefined` when it has none. */
  readonly archetypeOfStep: (specId: string, sessionId: string) => Promise<string | undefined>;
  readonly engine: SpecFlowEngine;
  readonly openWorkflow: () => Promise<WorkflowDependencies>;
  /** Whether automation of the Specification is on, and for which Tasks. */
  readonly automationOf: (
    specId: string,
  ) => Promise<{ readonly state: AutomationState; readonly tasks: readonly string[] }>;
  readonly projectId?: ProjectIdSource;
  readonly log: Pick<FastifyBaseLogger, 'warn'>;
}

/** The route of a Runtime without agent execution (no Engine, the demo): 503. */
export function createUnavailableDecisionSessionsFeature(): RuntimeFeature {
  return {
    authorizationResources: [],
    register(app) {
      app.register(decisionSessionsEndpoint, {});
    },
  };
}

/**
 * The agents that carry out decisions no step of the workflow does (ADR 0042): their Sessions, the
 * owner's start of one, and what the Engine asks to say who carries a decision out.
 */
export function createDecisionSessionsFeature(
  options: DecisionSessionsFeatureOptions,
): RuntimeFeature & {
  readonly decisions: DecisionSessions;
  readonly decisionAutomation: (specId: string) => Promise<DecisionAutomation>;
  /** For Sessions, when the claim of a Turn without an attempt settled. */
  readonly turnSettled: ReturnType<typeof createDecisionTurnCommit>;
  /** For Sessions: whether the role of a Session, from a step or a decision, may use the web. */
  readonly webAccess: SessionWebAccess;
} {
  const { engine, openWorkflow, automationOf, archetypeOfStep, projectId, log, ...dependencies } =
    options;
  const store = createDecisionStartStore(() =>
    join(engine.context.project.stateRoot, DECISION_SESSIONS_RELATIVE_DIR),
  );
  const readNote = async (specId: string, noteId: string) =>
    readAgentNoteForRead(await openWorkflow(), specId, noteId);
  const roleOfSession = createRoleOfSession({ archetypeOfStep, store, readNote });
  const decisions = createDecisionSessions({
    ...dependencies,
    readNote,
    roleOfSession,
    inForce: async (decision) => {
      const workflow = await openWorkflow();

      return () => assertDecisionInForce(workflow, decision);
    },
    commitsMade: (specId) => commitsMade(engine, specId),
    store,
  });

  return {
    decisions,
    webAccess: createWebAccess(roleOfSession, dependencies.agents),
    turnSettled: createDecisionTurnCommit({
      store,
      readNote,
      commit: (turn) => commitDecisionTurn(engine, turn),
      isBusy: (error) =>
        error instanceof ProjectControlLockError &&
        (error.code === 'CONTROL_LOCK_BUSY' || error.code === 'CONTROL_LOCK_RECOVERY_REQUIRED'),
      onFailure: (error, turn) =>
        log.warn({ err: error, ...turn }, 'The work of a decision could not be committed'),
    }),
    async decisionAutomation(specId) {
      try {
        const [automation, tries] = await Promise.all([
          automationOf(specId),
          decisions.tries(specId),
        ]);

        return { ...automation, tries };
      } catch (error) {
        // Pages stay readable, and automation starts nothing for a decision it knows nothing about.
        log.warn({ err: error, specId }, 'The Sessions of the decisions cannot be read');

        return { state: 'unreadable', tries: new Map() };
      }
    },
    authorizationResources: [],
    register(app) {
      app.register(decisionSessionsEndpoint, {
        decisions,
        ...(projectId ? { projectId } : {}),
      });
    },
  };
}
