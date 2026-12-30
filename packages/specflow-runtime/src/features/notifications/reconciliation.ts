import type { PendingNotificationInteraction, SessionNotificationContext } from '../sessions';
import type { NotificationDeliveryWorker } from './delivery';
import {
  formatAgentDisplayName,
  type NotificationDisplayNames,
  type ReadNotificationDisplayNames,
} from './messages';
import {
  processAutomationSnapshot,
  type AutomationStandingSnapshot,
} from './handlers/automation-standing-changed';
import { classifyInteractionNotification, classifyTaskChangeNotification } from './policy';
import {
  canPrincipalViewSession,
  resolveNotificationPrincipals,
  type NotificationAuthorizationDependencies,
} from './recipients';
import type { NotificationStore } from './store';

export interface OpenTaskChangeSignal {
  readonly specId: string;
  readonly attemptId: string;
  readonly proposalId: string;
  readonly sessionId?: string;
  readonly turnId?: string;
}

export interface NotificationReconciliationSources {
  readonly listPendingInteractions: () => Promise<readonly PendingNotificationInteraction[]>;
  readonly getSessionContext: (
    sessionId: string,
    turnId?: string,
  ) => Promise<SessionNotificationContext | undefined>;
  readonly listOpenTaskChanges?: () => Promise<readonly OpenTaskChangeSignal[]>;
  readonly listAutomationStandings?: () => Promise<readonly AutomationStandingSnapshot[]>;
  readonly readDisplayNames?: ReadNotificationDisplayNames;
}

export function createNotificationReconciliation(deps: {
  readonly store: NotificationStore;
  readonly worker: NotificationDeliveryWorker;
  readonly authz: NotificationAuthorizationDependencies;
  readonly sources: NotificationReconciliationSources;
  readonly intervalMs?: number;
  readonly onWarn?: (message: string, details?: Record<string, unknown>) => void;
}) {
  let timer: ReturnType<typeof setInterval> | undefined;
  let running = false;
  let stopped = false;
  let inFlight: Promise<void> | undefined;

  async function reconcileOnce(): Promise<void> {
    if (stopped || deps.store.isClosed()) {
      return;
    }

    if (running) {
      return inFlight;
    }

    running = true;
    inFlight = (async () => {
      try {
        const principals = deps.store.listAllSubscribedPrincipals();
        const baselineAt = deps.store.getBaselineAt();

        if (principals.length > 0 && !stopped && !deps.store.isClosed()) {
          // 1. Pending Session interactions (questions & permissions)
          const pending = await deps.sources.listPendingInteractions().catch(() => []);
          for (const item of pending) {
            if (stopped || deps.store.isClosed()) {
              return;
            }

            const ctx = await deps.sources
              .getSessionContext(item.sessionId, item.turnId)
              .catch(() => undefined);
            if (stopped || deps.store.isClosed()) {
              return;
            }

            const specId = ctx?.specId;
            const agentName = formatAgentDisplayName(ctx?.provider);
            const names: NotificationDisplayNames =
              specId && deps.sources.readDisplayNames
                ? await deps.sources
                    .readDisplayNames({ specId })
                    .catch((): NotificationDisplayNames => ({}))
                : {};
            const decision = classifyInteractionNotification({
              sessionId: item.sessionId,
              turnId: item.turnId,
              interactionId: item.interactionId,
              kind: item.kind,
              ...(specId ? { specId } : {}),
              ...(names.specTitle ? { specTitle: names.specTitle } : {}),
              ...(agentName ? { agentName } : {}),
            });
            const targets = resolveNotificationPrincipals(
              deps.authz,
              ctx?.turn?.execution?.initiator,
            );
            for (const principal of targets) {
              if (canPrincipalViewSession(deps.authz, principal, item.sessionId, specId)) {
                deps.worker.enqueueAndDeliver(principal, decision);
              }
            }
          }

          // 2. Open Task-change proposals
          if (deps.sources.listOpenTaskChanges && !stopped && !deps.store.isClosed()) {
            const taskChanges = await deps.sources.listOpenTaskChanges().catch(() => []);
            for (const tc of taskChanges) {
              if (stopped || deps.store.isClosed()) {
                return;
              }

              const ctx = tc.sessionId
                ? await deps.sources
                    .getSessionContext(tc.sessionId, tc.turnId)
                    .catch(() => undefined)
                : undefined;
              const agentName = formatAgentDisplayName(ctx?.provider);
              const names: NotificationDisplayNames = deps.sources.readDisplayNames
                ? await deps.sources
                    .readDisplayNames({ specId: tc.specId })
                    .catch((): NotificationDisplayNames => ({}))
                : {};
              const decision = classifyTaskChangeNotification({
                specId: tc.specId,
                attemptId: tc.attemptId,
                proposalId: tc.proposalId,
                ...(tc.sessionId ? { sessionId: tc.sessionId } : {}),
                ...(names.specTitle ? { specTitle: names.specTitle } : {}),
                ...(agentName ? { agentName } : {}),
              });
              const targets = resolveNotificationPrincipals(
                deps.authz,
                ctx?.turn?.execution?.initiator,
              );
              for (const principal of targets) {
                if (canPrincipalViewSession(deps.authz, principal, tc.sessionId, tc.specId)) {
                  deps.worker.enqueueAndDeliver(principal, decision);
                }
              }
            }
          }

          // 3. Automation standings and needsYou (skipping pre-baseline finished items)
          if (deps.sources.listAutomationStandings && !stopped && !deps.store.isClosed()) {
            const standings = await deps.sources.listAutomationStandings().catch(() => []);
            for (const snapshot of standings) {
              if (stopped || deps.store.isClosed()) {
                return;
              }

              if (
                snapshot.standing?.kind === 'finished' &&
                baselineAt &&
                snapshot.standing.since < baselineAt
              ) {
                continue;
              }

              await processAutomationSnapshot(
                snapshot,
                deps.authz,
                deps.worker,
                deps.sources.readDisplayNames,
              );
            }
          }
        }

        if (!stopped && !deps.store.isClosed()) {
          await deps.worker.drainDue();
        }
      } catch (error) {
        deps.onWarn?.('Notification reconciliation failed', { err: error });
      } finally {
        running = false;
        inFlight = undefined;
      }
    })();

    return inFlight;
  }

  return {
    start() {
      if (stopped || deps.store.isClosed()) {
        return;
      }

      // Record initial baseline so first-time subscribers do not receive historical completions.
      deps.store.setBaselineAtIfAbsent(new Date().toISOString());
      void reconcileOnce();
      const intervalMs = deps.intervalMs ?? 30_000;
      timer = setInterval(() => {
        void reconcileOnce();
      }, intervalMs);
      timer.unref?.();
    },

    reconcileOnce,

    async stop() {
      stopped = true;
      if (timer) {
        clearInterval(timer);
        timer = undefined;
      }

      await inFlight?.catch(() => undefined);
    },
  };
}
