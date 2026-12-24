import { join } from 'node:path';

import type { SpecFlowEngine, WorkflowDependencies } from '@nevo/specflow-engine';

import { agentStartRefusal, type AgentStepExecution } from '../agent-execution';
import type { RequestAuthorization } from '../auth';
import type { RuntimeFeature } from '../runtime-feature';
import type { ProjectIdSource } from '../specs';
import { automationEndpoint } from './endpoint';
import { createAutomationLoop, type AutomationLoop } from './loop';
import { AUTOMATION_RELATIVE_DIR, createFileAutomationStore } from './store';
import { engineAutomationViews, type AutomationViews } from './view';

export interface AutomationFeatureOptions {
  readonly engine: Pick<SpecFlowEngine, 'context'>;
  readonly openWorkflow: () => Promise<WorkflowDependencies>;
  readonly agentStepExecution: AgentStepExecution;
  /** Settles once the agents' providers answered their first check. */
  readonly providersReady?: () => Promise<void>;
  readonly authorizePrincipal: (principal: string) => RequestAuthorization | undefined;
  readonly projectId?: ProjectIdSource;
  /** Test seam. */
  readonly views?: AutomationViews;
}

export interface AutomationFeature extends RuntimeFeature {
  /** Looks again at every Specification with automation; a failure is logged, never thrown. */
  readonly lookAgain: () => void;
}

/**
 * Automation of a Specification: it starts the recommended agent for the next step of the chosen Tasks
 * through agent step execution, one at a time. It looks after a Turn ended or an agent asks
 * (`lookAgain`, from Sessions), after every successful change over HTTP, and once at startup; it does not
 * poll. Without `options` (no Engine, the demo) its routes answer 503.
 */
export function createAutomationFeature(options?: AutomationFeatureOptions): AutomationFeature {
  let loop: AutomationLoop | undefined;
  let onFailure: (error: unknown) => void = () => undefined;
  const lookAgain = () => {
    void loop?.lookAtAll().catch((error: unknown) => onFailure(error));
  };

  return {
    authorizationResources: [],
    lookAgain,
    register(app) {
      if (!options) {
        app.register(automationEndpoint, {});

        return;
      }

      const views = options.views ?? engineAutomationViews(options.openWorkflow);
      const store = createFileAutomationStore(
        () => join(options.engine.context.project.stateRoot, AUTOMATION_RELATIVE_DIR),
        (specId) =>
          app.log.warn({ specId }, 'The automation record cannot be read; automation is off'),
      );
      onFailure = (error) => app.log.warn({ err: error }, 'Automation could not look again');
      const { check, startAgentStepExecution, turnActivity } = options.agentStepExecution;
      const active = createAutomationLoop({
        store,
        views,
        agents: { check, startAgentStepExecution, turnActivity, refusal: agentStartRefusal },
        ...(options.projectId ? { projectId: options.projectId } : {}),
        authorizePrincipal: options.authorizePrincipal,
        onFailure: (specId, error) =>
          app.log.warn({ err: error, specId }, 'Automation of a Specification failed'),
      });
      app.register(automationEndpoint, {
        automation: { loop: active, store, views },
        ...(options.projectId ? { projectId: options.projectId } : {}),
      });
      app.addHook('onResponse', (request, reply, done) => {
        if (request.method !== 'GET' && request.method !== 'HEAD' && reply.statusCode < 400) {
          lookAgain();
        }

        done();
      });
      // The recovery of Sessions and attempts ran while the features registered.
      app.addHook('onListen', (done) => {
        void (async () => {
          await options.providersReady?.();
          loop = active;
          lookAgain();
        })().catch((error: unknown) => onFailure(error));
        done();
      });
      app.addHook('onClose', (_app, done) => {
        active.stop();
        done();
      });
    },
  };
}
