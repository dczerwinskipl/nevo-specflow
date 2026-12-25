import { join } from 'node:path';

import type { AutomationState } from '@nevo/specflow-contracts/automation';
import {
  assertDecisionInForce,
  readAgentNoteForRead,
  type DecisionAutomation,
  type SpecFlowEngine,
  type WorkflowDependencies,
} from '@nevo/specflow-engine';
import type { FastifyBaseLogger } from 'fastify';

import type { RuntimeFeature } from '../runtime-feature';
import type { ProjectIdSource } from '../specs';
import { commitsMade } from './commits';
import { decisionSessionsEndpoint } from './endpoint';
import {
  createDecisionSessions,
  type DecisionSessions,
  type DecisionSessionsDependencies,
} from './sessions';
import { DECISION_SESSIONS_RELATIVE_DIR, createDecisionStartStore } from './store';

export interface DecisionSessionsFeatureOptions extends Omit<
  DecisionSessionsDependencies,
  'store' | 'readNote' | 'inForce' | 'commitsMade'
> {
  readonly engine: SpecFlowEngine;
  readonly openWorkflow: () => Promise<WorkflowDependencies>;
  /** Whether automation of the Specification is on. */
  readonly automationState: (specId: string) => Promise<AutomationState>;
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
} {
  const { engine, openWorkflow, automationState, projectId, log, ...dependencies } = options;
  const decisions = createDecisionSessions({
    ...dependencies,
    readNote: async (specId, noteId) => readAgentNoteForRead(await openWorkflow(), specId, noteId),
    inForce: async (decision) => {
      const workflow = await openWorkflow();

      return () => assertDecisionInForce(workflow, decision);
    },
    commitsMade: (specId) => commitsMade(engine, specId),
    store: createDecisionStartStore(() =>
      join(engine.context.project.stateRoot, DECISION_SESSIONS_RELATIVE_DIR),
    ),
  });

  return {
    decisions,
    async decisionAutomation(specId) {
      try {
        const [state, tries] = await Promise.all([
          automationState(specId),
          decisions.tries(specId),
        ]);

        return { state, tries };
      } catch (error) {
        // Pages stay readable, and automation starts nothing for a decision it knows nothing about.
        log.warn({ err: error, specId }, 'The Sessions of the decisions cannot be read');

        return { state: 'off', tries: new Map() };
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
