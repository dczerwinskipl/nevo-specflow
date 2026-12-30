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
import { createDeliveryWorker, type RelevanceResult } from './delivery';
import { notificationsEndpoint } from './endpoint';
import { handleNotificationEvents } from './handlers';
import type { AutomationStandingSnapshot } from './handlers/automation-standing-changed';
import type { AttemptNotificationState } from './handlers/turn-asks';
import type { ReadNotificationDisplayNames } from './messages';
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
  readonly readDisplayNames?: ReadNotificationDisplayNames;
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

      const checkRelevance = async (logicalId: string): Promise<RelevanceResult> => {
        try {
          if (logicalId.startsWith('interaction:')) {
            const [, sessionId, turnId, interactionId] = logicalId.split(':');
            if (!sessionId || !turnId || !interactionId) {
              return 'active';
            }

            const ctx = await options.getSessionContext(sessionId, turnId);
            if (!ctx) {
              return 'unknown';
            }

            return ctx.pendingInteractions.some((i) => i.interactionId === interactionId)
              ? 'active'
              : 'resolved';
          }

          if (logicalId.startsWith('task-change:')) {
            const [, , attemptId, proposalId] = logicalId.split(':');
            if (!attemptId || !proposalId || !options.readAttemptState) {
              return 'active';
            }

            const state = await options.readAttemptState(attemptId);
            if (!state) {
              return 'unknown';
            }

            return state.openTaskChangeId === proposalId ? 'active' : 'resolved';
          }

          if (logicalId.startsWith('automation-blocker:')) {
            const [, specId, kind, cause, source] = logicalId.split(':');
            if (!specId || !kind) {
              return 'active';
            }

            const snapshot = await options.readAutomation(specId);
            if (!snapshot || snapshot.state === 'unreadable') {
              return 'unknown';
            }

            if (!snapshot.standing || snapshot.state === 'off') {
              return 'resolved';
            }

            if (snapshot.state === 'paused' && snapshot.pausedBy === 'owner') {
              return 'resolved';
            }

            const matches =
              snapshot.standing.kind === kind &&
              (snapshot.standing.cause ?? 'none') === cause &&
              (snapshot.standing.source ?? 'none') === source;

            return matches ? 'active' : 'resolved';
          }

          if (logicalId.startsWith('automation-need:')) {
            const [, specId, taskId, cause] = logicalId.split(':');
            if (!specId || !taskId || !cause) {
              return 'active';
            }

            const snapshot = await options.readAutomation(specId);
            if (!snapshot || snapshot.state === 'unreadable') {
              return 'unknown';
            }

            if (snapshot.state === 'off') {
              return 'resolved';
            }

            if (snapshot.state === 'paused' && snapshot.pausedBy === 'owner') {
              return 'resolved';
            }

            return snapshot.needsYou.some((n) => n.taskId === taskId && n.cause === cause)
              ? 'active'
              : 'resolved';
          }

          return 'active';
        } catch {
          return 'unknown';
        }
      };

      const worker = createDeliveryWorker({
        store,
        transport,
        vapid,
        authz: options.authz,
        checkRelevance,
        now,
        onWarn: (message, details) => app.log.warn(details ?? {}, message),
      });

      const unsubscribeEvents = handleNotificationEvents(options.events, {
        getSessionContext: options.getSessionContext,
        ...(options.readAttemptState ? { readAttemptState: options.readAttemptState } : {}),
        ...(options.readDisplayNames ? { readDisplayNames: options.readDisplayNames } : {}),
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
          ...(options.readDisplayNames ? { readDisplayNames: options.readDisplayNames } : {}),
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

      app.addHook('onClose', async () => {
        unsubscribeEvents();
        await reconciliation.stop();
        await worker.close();
        if (!options.store) {
          store.close();
        }
      });

      reconciliation.start();
    },
  };
}
