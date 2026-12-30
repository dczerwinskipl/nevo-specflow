import { join } from 'node:path';

import type { AutomationState } from '@nevo/specflow-contracts/automation';
import {
  readCheckoutChangesDigest,
  resolveSpecificationForRead,
  specificationGitOperationOf,
  type SpecFlowEngine,
  type WorkflowDependencies,
} from '@nevo/specflow-engine';

import type { EventPublisher, EventSubscriptions } from '../../events';
import { agentStartRefusal, type AgentStepExecution } from '../agent-execution';
import type { RequestAuthorization } from '../auth';
import type { DecisionSessions } from '../decision-sessions';
import type { RuntimeFeature } from '../runtime-feature';
import type { SessionEvents } from '../sessions';
import type { ProjectIdSource } from '../specs';
import { automationEndpoint } from './endpoint';
import type { AutomationEvents } from './events';
import { handleSessionEvents } from './handlers';
import { createAutomationLoop, type AutomationLoop } from './loop';
import { AUTOMATION_RELATIVE_DIR, createFileAutomationStore, readForDisplay } from './store';
import { engineAutomationViews, type AutomationViews } from './view';

/** What automation of a Specification does and with which Tasks. */
export interface AutomationNow {
  /** `unreadable`: nobody can tell, and it starts nothing. */
  readonly state: AutomationState;
  readonly tasks: readonly string[];
}

/** Automation of a Specification on this machine, from its record alone (the CLI too). */
export async function readAutomation(stateRoot: string, specId: string): Promise<AutomationNow> {
  const record = await readForDisplay(
    createFileAutomationStore(() => join(stateRoot, AUTOMATION_RELATIVE_DIR)),
    specId,
  );
  if (typeof record === 'string') {
    return { state: 'unreadable', tasks: [] };
  }

  return { state: record?.state ?? 'off', tasks: record?.scope.tasks ?? [] };
}

export interface AutomationFeatureOptions {
  readonly engine: SpecFlowEngine;
  readonly openWorkflow: () => Promise<WorkflowDependencies>;
  readonly agentStepExecution: AgentStepExecution;
  /** Carries out the decisions no step does. */
  readonly decisions: DecisionSessions;
  /** Where Sessions say what happened to a Turn, and Automation publishes standing changes. */
  readonly events: EventSubscriptions<SessionEvents> & EventPublisher<AutomationEvents>;
  /** Settles once the agents' providers answered their first check. */
  readonly providersReady?: () => Promise<void>;
  /** Checks the agents' providers again (their own rules say how much of it runs). */
  readonly recheckProviders?: () => Promise<unknown>;
  readonly authorizePrincipal: (principal: string) => RequestAuthorization | undefined;
  readonly projectId?: ProjectIdSource;
  /**
   * Whether this Runtime has the Session store of the project. Only that one starts agents and changes
   * the record of automation; one without Sessions, or beside it, does neither.
   */
  readonly ownsSessions: () => boolean;
  /** Test seams. */
  readonly views?: AutomationViews;
  readonly resolve?: (specId: string) => Promise<unknown>;
}

/**
 * Automation of a Specification: it starts the recommended agent for the next step of the chosen Tasks
 * through agent step execution, one at a time. It looks when Sessions say what happened to a Turn
 * (`handlers`), after every successful change over HTTP, once at startup, and about once a minute while
 * something holds it: another process may have changed that. Without `options` (no
 * Engine, the demo) its routes answer 503.
 */
export function createAutomationFeature(options?: AutomationFeatureOptions): RuntimeFeature & {
  readonly read: (specId: string) => Promise<AutomationNow>;
  readonly readStanding: (specId: string) => Promise<
    | {
        readonly specId: string;
        readonly principal: string;
        readonly state: AutomationState;
        readonly pausedBy?: 'owner' | 'specification-returned';
        readonly standing?: import('@nevo/specflow-contracts/automation').AutomationStanding;
        readonly needsYou: readonly import('@nevo/specflow-contracts/automation').AutomationNeed[];
      }
    | undefined
  >;
  readonly listStandings: () => Promise<
    readonly {
      readonly specId: string;
      readonly principal: string;
      readonly state: AutomationState;
      readonly pausedBy?: 'owner' | 'specification-returned';
      readonly standing?: import('@nevo/specflow-contracts/automation').AutomationStanding;
      readonly needsYou: readonly import('@nevo/specflow-contracts/automation').AutomationNeed[];
    }[]
  >;
} {
  let loop: AutomationLoop | undefined;
  let onFailure: (error: unknown) => void = () => undefined;
  /** Looks at every Specification with automation; a failure is logged, never thrown. */
  const lookAgain = () => {
    void loop?.lookAtAll().catch((error: unknown) => onFailure(error));
  };

  const directory = () => join(options!.engine.context.project.stateRoot, AUTOMATION_RELATIVE_DIR);

  return {
    read: async (specId) =>
      options
        ? readAutomation(options.engine.context.project.stateRoot, specId)
        : { state: 'off', tasks: [] },
    readStanding: async (specId) => {
      if (!options) {
        return undefined;
      }

      const record = await readForDisplay(createFileAutomationStore(directory), specId);
      if (!record || typeof record === 'string') {
        return undefined;
      }

      return {
        specId: record.specId,
        principal: record.principal,
        state: record.state,
        ...(record.pausedBy !== undefined ? { pausedBy: record.pausedBy } : {}),
        ...(record.standing !== undefined ? { standing: record.standing } : {}),
        needsYou: record.needsYou,
      };
    },
    listStandings: async () => {
      if (!options) {
        return [];
      }

      const fileStore = createFileAutomationStore(directory);
      const specIds = await fileStore.list().catch(() => []);
      const results = [];
      for (const specId of specIds) {
        const record = await readForDisplay(fileStore, specId).catch(() => undefined);
        if (record && typeof record !== 'string') {
          results.push({
            specId: record.specId,
            principal: record.principal,
            state: record.state,
            ...(record.pausedBy !== undefined ? { pausedBy: record.pausedBy } : {}),
            ...(record.standing !== undefined ? { standing: record.standing } : {}),
            needsYou: record.needsYou,
          });
        }
      }

      return results;
    },
    authorizationResources: [],
    register(app) {
      if (!options) {
        app.register(automationEndpoint, {});

        return;
      }

      const views = options.views ?? engineAutomationViews(options.openWorkflow);
      const store = createFileAutomationStore(
        directory,
        (specId) =>
          app.log.warn({ specId }, 'The automation record is damaged; automation starts nothing'),
        (specId, err) =>
          app.log.warn({ err, specId }, 'The damaged automation record could not be copied'),
      );
      onFailure = (error) => app.log.warn({ err: error }, 'Automation could not look again');
      const { check, startAgentStepExecution, turnAdmitted, turnActivity, startedBy } =
        options.agentStepExecution;
      let rechecking = false;
      const recheckProviders = () => {
        if (rechecking) {
          return;
        }

        rechecking = true;
        void (async () => options.recheckProviders?.())()
          .catch((error: unknown) => onFailure(error))
          .finally(() => {
            rechecking = false;
          });
      };

      const active = createAutomationLoop({
        recheckProviders,
        store,
        views,
        agents: {
          check,
          startAgentStepExecution,
          turnAdmitted,
          turnActivity,
          startedBy,
          refusal: agentStartRefusal,
        },
        decisions: options.decisions,
        ...(options.projectId ? { projectId: options.projectId } : {}),
        authorizePrincipal: options.authorizePrincipal,
        changesDigest: (specId) => readCheckoutChangesDigest(options.engine, specId),
        gitOperation: (specId) => specificationGitOperationOf(options.engine, specId),
        onStandingChanged: (event) => options.events.emit('automation.standing-changed', event),
        onFailure: (specId, error) =>
          app.log.warn({ err: error, specId }, 'Automation of a Specification failed'),
      });
      app.register(automationEndpoint, {
        automation: {
          loop: active,
          store,
          views,
          resolve:
            options.resolve ?? ((specId) => resolveSpecificationForRead(options.engine, specId)),
          runs: options.ownsSessions,
        },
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
        if (!options.ownsSessions()) {
          done();

          return;
        }

        void (async () => {
          // A start asks its provider itself, so automation goes on without their first check.
          await options.providersReady?.().catch(onFailure);
          loop = active;
          lookAgain();
        })();

        done();
      });
      const unsubscribe = handleSessionEvents(options.events, () => loop);
      // Before Sessions close: the end of their Turns must not start another agent.
      app.addHook('preClose', (done) => {
        unsubscribe();
        active.stop();
        done();
      });
    },
  };
}
