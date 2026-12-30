import type { PendingNotificationInteraction, SessionNotificationContext } from '../sessions';
import type { NotificationDeliveryWorker } from './delivery';
import { classifyInteractionNotification } from './policy';
import {
  resolveNotificationPrincipals,
  type NotificationAuthorizationDependencies,
} from './recipients';
import type { NotificationStore } from './store';

export interface NotificationReconciliationSources {
  readonly listPendingInteractions: () => Promise<readonly PendingNotificationInteraction[]>;
  readonly getSessionContext: (
    sessionId: string,
    turnId?: string,
  ) => Promise<SessionNotificationContext | undefined>;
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

  async function reconcileOnce(): Promise<void> {
    if (running) {
      return;
    }

    running = true;
    try {
      // Only reconcile active signals when at least one principal has a subscription.
      const principals = deps.store.listAllSubscribedPrincipals();
      if (principals.length > 0) {
        const pending = await deps.sources.listPendingInteractions().catch(() => []);
        for (const item of pending) {
          const ctx = await deps.sources
            .getSessionContext(item.sessionId, item.turnId)
            .catch(() => undefined);
          const decision = classifyInteractionNotification({
            sessionId: item.sessionId,
            turnId: item.turnId,
            interactionId: item.interactionId,
            kind: item.kind,
          });
          const targets = resolveNotificationPrincipals(
            deps.authz,
            ctx?.turn?.execution?.initiator,
          );
          for (const principal of targets) {
            deps.worker.enqueueAndDeliver(principal, decision);
          }
        }
      }

      await deps.worker.drainDue();
    } catch (error) {
      deps.onWarn?.('Notification reconciliation failed', { err: error });
    } finally {
      running = false;
    }
  }

  return {
    start() {
      // Record initial baseline so first-time subscribers do not receive historical backlogs.
      deps.store.setBaselineAtIfAbsent(new Date().toISOString());
      void reconcileOnce();
      const intervalMs = deps.intervalMs ?? 30_000;
      timer = setInterval(() => {
        void reconcileOnce();
      }, intervalMs);
      timer.unref?.();
    },

    reconcileOnce,

    stop() {
      if (timer) {
        clearInterval(timer);
        timer = undefined;
      }
    },
  };
}
