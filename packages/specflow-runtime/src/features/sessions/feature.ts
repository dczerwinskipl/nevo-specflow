import { SessionCapabilities } from '@nevo/specflow-contracts/sessions';
import type { AgentStepOrigins, SessionStepAttempts } from './http/agent-step';

import type { EventPublisher } from '../../events';
import type { RuntimeFeature } from '../runtime-feature';
import type { SessionEvents } from './events';
import { DEFAULT_MAX_CONCURRENT_AGENTS, type SessionsFeatureConfig } from './configuration';
import { openSessionStore } from './persistence/store';
import { createSessionCoordinator } from './lifecycle/coordinator';
import { createMockDriver } from './providers/mock';
import type { SessionDriver } from './providers/driver';
import { registerSessionRoutes } from './http/routes';
import type { SessionListSource } from './http/list';
import type { DemoManagedSessionReads } from './demo/managed-reads';
import { SessionError } from './errors';
import { createClaudeDriver } from './providers/claude/driver';
import { createCodexDriver } from './providers/codex/driver';
import { createAntigravityDriver } from './providers/antigravity/driver';
import { homedir } from 'node:os';
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import type { SpecFlowEngine } from '@nevo/specflow-engine';
import {
  createEngineSessionEffects,
  workspaceExecutionIdentity,
  type AgentAttemptSettlement,
  type AgentTurnAdmission,
  type SettledTurn,
} from './effects/engine';
import type { SessionCoordinator } from './lifecycle/coordinator';
import { createSpecificationWorkspaceResolver } from './workspace/specification-workspace';
import { withheldProviderDescriptor } from './providers/withheld';
import type { InvocationCapabilities } from './lifecycle/invocation-capabilities';
import type { SessionArtifacts } from './turn-artifacts/port';
import type { SessionWebAccess } from './web-access/session';

/**
 * The registered Sessions runtime, read at request time by the features composed over it (the
 * Session association module). `coordinator` is absent while managed Sessions are disabled.
 */
export interface SessionsRuntime {
  readonly coordinator: SessionCoordinator | undefined;
  /** The verified Session store project. */
  readonly projectId: string | undefined;
}

export function createSessionsFeature(
  options: {
    config?: SessionsFeatureConfig;
    storage?: { directory: string; projectId: string; workspace?: string };
    driver?: SessionDriver | readonly SessionDriver[];
    /** Demo mode: the catalogue's Session list, served without managed Sessions. */
    demoList?: { source: SessionListSource; projectId: string };
    /** Demo mode: the read-only reads of the managed Session screen. */
    demoReads?: DemoManagedSessionReads;
    engine?: SpecFlowEngine;
    /** Turns registered by workspace, shared with Close (the composition root wires one). */
    workspaceOccupancy?: {
      beginTurn(workspaceId: string, sessionId: string): { end(): void } | undefined;
    };
    /** The invocation capabilities of write Turns (the agent-execution feature, D11). */
    invocationCapabilities?: InvocationCapabilities;
    /** The artifacts of Turns (the artifacts feature). */
    artifacts?: SessionArtifacts;
    /** The finalize that settles a Turn of an agent attempt (the agent-execution feature, D12). */
    settleAgentAttempt?: AgentAttemptSettlement;
    /** Applies the owner's saved answers in a checkout (ADR 0049). */
    applySavedAnswers?: (workspaceId: string) => Promise<void>;
    /** The admission and abandon judgement of agent attempt Turns (the agent-execution feature). */
    agentTurns?: AgentTurnAdmission;
    /** What follows the end of a Turn without an attempt (the decision Sessions feature). */
    turnSettled?: SettledTurn;
    /** Whether the role a Session works in may use the web (the decision Sessions feature). */
    webAccess?: SessionWebAccess;
    /** The step and attempt of agent step execution Sessions (the agent-execution feature). */
    agentStepOrigins?: AgentStepOrigins;
    /** The agent step attempts of a Session with their finishing Turns (agent-execution). */
    stepAttempts?: SessionStepAttempts;
    /** Where Sessions say what happened to a Turn. */
    events?: EventPublisher<SessionEvents>;
  } = {},
): RuntimeFeature & { readonly runtime: SessionsRuntime } {
  let registered: SessionCoordinator | undefined;
  const runtime: SessionsRuntime = {
    get coordinator() {
      return registered;
    },
    projectId: options.storage?.projectId,
  };

  return {
    runtime,
    authorizationResources: [SessionCapabilities],
    async register(app) {
      const enabled = options.config?.enabled === true;
      if (enabled && !options.storage) {
        throw new SessionError(
          'SESSION_STORE_UNAVAILABLE',
          'Verified Session storage context is required.',
        );
      }

      const claude = options.config?.providers.claude;
      const codex = options.config?.providers.codex;
      const antigravity = options.config?.providers.antigravity;
      if (
        enabled &&
        (claude?.enabled || codex?.enabled || antigravity?.enabled) &&
        !options.storage?.workspace
      ) {
        throw new SessionError(
          'SESSION_STORE_UNAVAILABLE',
          'Verified workspace context is required for native providers.',
        );
      }

      const drivers: SessionDriver[] = [];
      const effects =
        enabled &&
        options.engine &&
        options.storage?.workspace === options.engine.workspace.root &&
        options.storage.projectId === options.engine.context.project.projectId
          ? createEngineSessionEffects(options.engine, {
              ...(options.settleAgentAttempt
                ? { settleAgentAttempt: options.settleAgentAttempt }
                : {}),
              ...(options.agentTurns ? { agentTurns: options.agentTurns } : {}),
              ...(options.applySavedAnswers
                ? { applySavedAnswers: options.applySavedAnswers }
                : {}),
              ...(options.turnSettled ? { turnSettled: options.turnSettled } : {}),
              maxConcurrentAgents:
                options.config?.maxConcurrentAgents ?? DEFAULT_MAX_CONCURRENT_AGENTS,
              log: app.log,
            })
          : undefined;
      if (options.config?.providers.mock.enabled) {
        drivers.push(createMockDriver());
      }

      if (enabled && claude?.enabled) {
        drivers.push(
          createClaudeDriver({
            workspace: options.storage!.workspace!,
            temporaryRoot: join(options.storage!.directory, 'provider-temporary'),
            executable: claude.executable,
            ...(claude.compatibility ? { compatibility: claude.compatibility } : {}),
            ...(claude.defaultModeId ? { defaultModeId: claude.defaultModeId } : {}),
            managedWrites: effects !== undefined,
            logRejection: (reason) => app.log.warn({ provider: 'claude' }, reason),
            logIgnored: (kind) =>
              app.log.warn(
                { provider: 'claude', frame: kind },
                'Claude sent a frame SpecFlow does not know; it was ignored.',
              ),
            logModeFailure: (mode, reason) =>
              app.log.warn(
                { provider: 'claude', mode, reason },
                'The check of a native Claude mode failed; it is repeated.',
              ),
            logBuiltinPlugins: (plugins, version) =>
              app.log.debug(
                { provider: 'claude', ...(version ? { version } : {}), plugins },
                'Claude reported built-in plugins at init.',
              ),
          }),
        );
      }

      if (enabled && codex?.enabled) {
        drivers.push(
          createCodexDriver({
            workspace: options.storage!.workspace!,
            temporaryRoot: join(options.storage!.directory, 'provider-temporary'),
            // Auth and native history must never be copied into the project/worktree.
            homeRoot: join(
              homedir(),
              '.nevo',
              'runtime',
              'providers',
              'codex',
              createHash('sha256').update(options.storage!.projectId).digest('hex'),
            ),
            executable: codex.executable,
            ...(codex.compatibility ? { compatibility: codex.compatibility } : {}),
            ...(codex.defaultModeId ? { defaultModeId: codex.defaultModeId } : {}),
            managedWrites: effects !== undefined,
            ...(codex.logErrorOutput ? { logErrorOutput: true } : {}),
            logStop: (reason, stderr) =>
              app.log.warn({ provider: 'codex', ...(stderr ? { stderr } : {}) }, reason),
            logIgnored: (name) =>
              app.log.warn(
                { provider: 'codex', frame: name },
                'Codex sent a notification or item SpecFlow does not know; it was ignored.',
              ),
          }),
        );
      }

      if (enabled && antigravity?.enabled) {
        drivers.push(
          createAntigravityDriver({
            workspace: options.storage!.workspace!,
            temporaryRoot: join(options.storage!.directory, 'provider-temporary'),
            homeRoot: join(
              homedir(),
              '.nevo',
              'runtime',
              'providers',
              'antigravity',
              createHash('sha256').update(options.storage!.projectId).digest('base64url'),
            ),
            executable: antigravity.executable,
            ...(antigravity.compatibility ? { compatibility: antigravity.compatibility } : {}),
            ...(antigravity.defaultModeId ? { defaultModeId: antigravity.defaultModeId } : {}),
            // File hooks hold native path identities; commands need one-shot host approval.
            managedWrites: effects !== undefined,
            logRejection: (reason) => app.log.warn({ provider: 'antigravity' }, reason),
          }),
        );
      }

      const store = enabled ? await openSessionStore(options.storage!) : undefined;
      const coordinator = store
        ? createSessionCoordinator(
            store,
            options.driver ?? drivers,
            options.storage!.projectId,
            options.config?.providers.mock.enabled === true ||
              claude?.enabled === true ||
              codex?.enabled === true ||
              antigravity?.enabled === true,
            options.storage?.workspace
              ? {
                  kind: 'read-only',
                  workspace: options.storage.workspace,
                  temporaryRoot: join(options.storage.directory, 'provider-temporary'),
                  ...(effects
                    ? { workspaceIdentity: workspaceExecutionIdentity(options.engine!) }
                    : {}),
                }
              : { kind: 'no-effects' },
            effects,
            // Only an Engine opened in the verified Session workspace resolves Specification
            // workspaces; without one every Session keeps the Runtime's checkout.
            options.engine && options.storage?.workspace === options.engine.workspace.root
              ? createSpecificationWorkspaceResolver(options.engine)
              : undefined,
            options.workspaceOccupancy,
            options.invocationCapabilities,
            app.log,
            options.events,
            options.artifacts,
            {
              ...(options.config?.webEnabled === undefined
                ? {}
                : { enabled: options.config.webEnabled }),
              ...(options.webAccess ? { allowedFor: options.webAccess } : {}),
            },
          )
        : undefined;
      if (coordinator) {
        app.addHook('onClose', () => coordinator.close());
      }

      registered = coordinator;

      if (coordinator) {
        await coordinator.recoverEffects();
        // Content a crash or a locked file left behind; the Runtime works without this.
        await options.artifacts
          ?.sweep()
          .catch((error: unknown) =>
            app.log.warn({ err: error }, 'Unused artifact content could not be removed.'),
          );
      }

      // The first probe of each provider starts now, in the background: startup does not wait for
      // it, and the first catalogue read waits only for what is still running of it.
      if (coordinator && (claude?.enabled || codex?.enabled || antigravity?.enabled)) {
        void coordinator.providers().catch(() => undefined);
      }

      registerSessionRoutes(app, {
        coordinator,
        projectId: options.storage?.projectId,
        ...(enabled && options.config?.withheld
          ? { withheldProviders: options.config.withheld.map(withheldProviderDescriptor) }
          : {}),
        ...(options.demoList ? { demoList: options.demoList } : {}),
        ...(options.demoReads ? { demoReads: options.demoReads } : {}),
        ...(options.agentStepOrigins ? { agentStepOrigins: options.agentStepOrigins } : {}),
        ...(options.stepAttempts ? { stepAttempts: options.stepAttempts } : {}),
        ...(options.agentTurns?.attemptMessaging && options.agentTurns.ownerMessage
          ? {
              attemptMessaging: options.agentTurns.attemptMessaging.bind(options.agentTurns),
              ownerMessage: options.agentTurns.ownerMessage.bind(options.agentTurns),
            }
          : {}),
        ...(enabled &&
        options.engine &&
        options.storage?.workspace === options.engine.workspace.root
          ? { engine: options.engine }
          : {}),
        ...(options.storage?.workspace ? { fallbackWorkspace: options.storage.workspace } : {}),
      });
    },
  };
}
