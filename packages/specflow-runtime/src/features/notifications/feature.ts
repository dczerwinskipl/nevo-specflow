import { join } from 'node:path';

import type { EventSubscriptions } from '../../events';
import type { AutomationEvents } from '../automation';
import type { RuntimeFeature } from '../runtime-feature';
import type {
  PendingNotificationInteraction,
  SessionEvents,
  SessionNotificationContext,
} from '../sessions';
import { createWebPushTransport, generateVapidKeys, type PushTransport } from './channels/web-push';
import { createDeliveryWorker } from './delivery';
import { notificationsEndpoint } from './endpoint';
import { handleNotificationEvents } from './handlers';
import type { AutomationStandingSnapshot } from './handlers/automation-standing-changed';
import type { AttemptNotificationState } from './handlers/turn-asks';
import type { NotificationAuthorizationDependencies } from './recipients';
import { createNotificationReconciliation, type OpenTaskChangeSignal } from './reconciliation';
import { createNotificationStore, type NotificationStore } from './store';

export interface NotificationsFeatureOptions {
  readonly stateRoot: string;
  readonly events: EventSubscriptions<SessionEvents & AutomationEvents>;
  readonly authz: NotificationAuthorizationDependencies;
  readonly ownsNotifications: () => boolean;
  readonly getSessionContext: (
    sessionId: string,
    turnId?: string,
  ) => Promise<SessionNotificationContext | undefined>;
  readonly listPendingInteractions: () => Promise<readonly PendingNotificationInteraction[]>;
  readonly readAttemptState?: (attemptId: string) => Promise<AttemptNotificationState | undefined>;
  readonly listOpenTaskChanges?: () => Promise<readonly OpenTaskChangeSignal[]>;
  readonly readAutomation: (specId: string) => Promise<AutomationStandingSnapshot | undefined>;
  readonly listAutomationStandings?: () => Promise<readonly AutomationStandingSnapshot[]>;
  readonly vapidSubject?: string;
  /** Test seams. */
  readonly store?: NotificationStore;
  readonly transport?: PushTransport;
  readonly reconciliationIntervalMs?: number;
  readonly now?: () => Date;
}

export function createNotificationsFeature(options?: NotificationsFeatureOptions): RuntimeFeature {
  return {
    authorizationResources: [],
    register(app) {
      if (!options?.ownsNotifications()) {
        app.register(notificationsEndpoint, {});

        return;
      }

      const now = options.now ?? (() => new Date());
      let store: NotificationStore;
      let vapid;
      try {
        store =
          options.store ??
          createNotificationStore(
            join(options.stateRoot, 'runtime', 'notifications', 'notifications.sqlite'),
          );
        vapid = store.getOrCreateVapidIdentity(
          options.vapidSubject ?? 'mailto:notifications@localhost.invalid',
          generateVapidKeys,
          now().toISOString(),
        );
      } catch (error) {
        app.log.warn(
          { err: error },
          'Notifications store initialization failed; notifications disabled for this Runtime',
        );
        app.register(notificationsEndpoint, {});

        return;
      }

      const transport = options.transport ?? createWebPushTransport();

      const isRelevant = async (logicalId: string): Promise<boolean> => {
        if (logicalId.startsWith('interaction:')) {
          const [, sessionId, turnId, interactionId] = logicalId.split(':');
          if (!sessionId || !turnId || !interactionId) {
            return true;
          }

          const ctx = await options.getSessionContext(sessionId, turnId).catch(() => undefined);
          if (!ctx) {
            return false;
          }

          return ctx.pendingInteractions.some((i) => i.interactionId === interactionId);
        }

        if (logicalId.startsWith('task-change:')) {
          const [, , attemptId, proposalId] = logicalId.split(':');
          if (!attemptId || !proposalId || !options.readAttemptState) {
            return true;
          }

          const state = await options.readAttemptState(attemptId).catch(() => undefined);

          return state?.openTaskChangeId === proposalId;
        }

        if (logicalId.startsWith('automation-blocker:')) {
          const [, specId, kind, cause, source] = logicalId.split(':');
          if (!specId || !kind) {
            return true;
          }

          const snapshot = await options.readAutomation(specId).catch(() => undefined);
          if (!snapshot?.standing || snapshot.state === 'off') {
            return false;
          }

          if (snapshot.state === 'paused' && snapshot.pausedBy === 'owner') {
            return false;
          }

          return (
            snapshot.standing.kind === kind &&
            (snapshot.standing.cause ?? 'none') === cause &&
            (snapshot.standing.source ?? 'none') === source
          );
        }

        if (logicalId.startsWith('automation-need:')) {
          const [, specId, taskId, cause] = logicalId.split(':');
          if (!specId || !taskId || !cause) {
            return true;
          }

          const snapshot = await options.readAutomation(specId).catch(() => undefined);
          if (!snapshot || snapshot.state === 'off') {
            return false;
          }

          return snapshot.needsYou.some((n) => n.taskId === taskId && n.cause === cause);
        }

        return true;
      };

      const worker = createDeliveryWorker({
        store,
        transport,
        vapid,
        authz: options.authz,
        isRelevant,
        now,
        onWarn: (message, details) => app.log.warn(details ?? {}, message),
      });

      const unsubscribeEvents = handleNotificationEvents(options.events, {
        getSessionContext: options.getSessionContext,
        ...(options.readAttemptState ? { readAttemptState: options.readAttemptState } : {}),
        readAutomation: options.readAutomation,
        authz: options.authz,
        worker,
      });

      const reconciliation = createNotificationReconciliation({
        store,
        worker,
        authz: options.authz,
        sources: {
          listPendingInteractions: options.listPendingInteractions,
          getSessionContext: options.getSessionContext,
          ...(options.listOpenTaskChanges
            ? { listOpenTaskChanges: options.listOpenTaskChanges }
            : {}),
          ...(options.listAutomationStandings
            ? { listAutomationStandings: options.listAutomationStandings }
            : {}),
        },
        ...(options.reconciliationIntervalMs !== undefined
          ? { intervalMs: options.reconciliationIntervalMs }
          : {}),
        onWarn: (message, details) => app.log.warn(details ?? {}, message),
      });

      app.register(notificationsEndpoint, {
        notifications: {
          store,
          vapid,
          transport,
          now,
        },
      });

      app.addHook('onReady', () => {
        reconciliation.start();
      });

      app.addHook('onClose', async () => {
        unsubscribeEvents();
        await reconciliation.stop();
        await worker.close();
        if (!options.store) {
          store.close();
        }
      });
    },
  };
}
