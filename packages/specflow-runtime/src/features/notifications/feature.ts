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
import type { NotificationAuthorizationDependencies } from './recipients';
import { createNotificationReconciliation } from './reconciliation';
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
  readonly hasOpenTaskChange?: (specId: string, attemptId: string) => Promise<boolean>;
  readonly hasSettledAttemptResult?: (
    specId: string | undefined,
    attemptId: string,
  ) => Promise<boolean>;
  readonly readAutomation: (specId: string) => Promise<AutomationStandingSnapshot | undefined>;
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
      const store =
        options.store ??
        createNotificationStore(
          join(options.stateRoot, 'runtime', 'notifications', 'notifications.sqlite'),
        );
      const vapid = store.getOrCreateVapidIdentity(
        options.vapidSubject ?? 'mailto:notifications@localhost.invalid',
        generateVapidKeys,
        now().toISOString(),
      );
      const transport = options.transport ?? createWebPushTransport();
      const worker = createDeliveryWorker({
        store,
        transport,
        vapid,
        authz: options.authz,
        now,
        onWarn: (message, details) => app.log.warn(details ?? {}, message),
      });

      const unsubscribeEvents = handleNotificationEvents(options.events, {
        getSessionContext: options.getSessionContext,
        ...(options.hasOpenTaskChange ? { hasOpenTaskChange: options.hasOpenTaskChange } : {}),
        ...(options.hasSettledAttemptResult
          ? { hasSettledAttemptResult: options.hasSettledAttemptResult }
          : {}),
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

      app.addHook('onClose', (_instance, done) => {
        unsubscribeEvents();
        reconciliation.stop();
        worker.close();
        if (!options.store) {
          store.close();
        }

        done();
      });
    },
  };
}
