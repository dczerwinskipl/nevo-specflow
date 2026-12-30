import type { PushTransport, VapidIdentity } from './channels/web-push';
import { redactProviderLimitPayload, type NotificationDecision } from './policy';
import {
  canPrincipalViewSession,
  canPrincipalViewSpec,
  shouldDeliverToPrincipal,
  type NotificationAuthorizationDependencies,
} from './recipients';
import type { NotificationStore, PendingDelivery } from './store';

const MAX_ATTEMPTS = 5;
const CONCURRENCY_LIMIT = 4;
const RETENTION_MS = 7 * 24 * 60 * 60 * 1000;

export interface NotificationDeliveryWorker {
  enqueueAndDeliver(principal: string, decision: NotificationDecision): void;
  resolvePrefix(logicalIdPrefix: string, exceptLogicalIdPrefix?: string): void;
  drainDue(): Promise<void>;
  close(): Promise<void>;
}

export function createDeliveryWorker(deps: {
  readonly store: NotificationStore;
  readonly transport: PushTransport;
  readonly vapid: VapidIdentity;
  readonly authz: NotificationAuthorizationDependencies;
  readonly isRelevant?: (logicalId: string) => Promise<boolean>;
  readonly now?: () => Date;
  readonly random?: () => number;
  readonly onWarn?: (message: string, details?: Record<string, unknown>) => void;
}): NotificationDeliveryWorker {
  const now = deps.now ?? (() => new Date());
  const random = deps.random ?? Math.random;
  let closed = false;
  let draining = false;
  let drainAgain = false;
  let activeDrain: Promise<void> | undefined;

  function computeNextRetry(attempts: number, retryAfterSeconds?: number): string {
    const baseDelayMs =
      retryAfterSeconds !== undefined
        ? Math.min(Math.max(retryAfterSeconds, 5), 3600) * 1000
        : Math.min(15_000 * 2 ** Math.max(0, attempts - 1), 15 * 60 * 1000);
    const jitterMs = Math.floor(baseDelayMs * 0.2 * random());

    return new Date(now().getTime() + baseDelayMs + jitterMs).toISOString();
  }

  function authorizeAndPreparePayload(delivery: PendingDelivery) {
    if (!shouldDeliverToPrincipal(deps.store, delivery.principal, delivery.category)) {
      return undefined;
    }

    const { specId, sessionId, cause } = delivery.context;
    if (sessionId) {
      if (!canPrincipalViewSession(deps.authz, delivery.principal, sessionId, specId)) {
        return undefined;
      }

      return delivery.payload;
    }

    if (specId) {
      const access = canPrincipalViewSpec(deps.authz, delivery.principal, specId);
      if (!access.allowed) {
        return undefined;
      }

      if (cause === 'provider-limit' && !access.canViewProviderLimits) {
        return redactProviderLimitPayload(delivery.payload, specId);
      }

      return delivery.payload;
    }

    return deps.authz.authorizePrincipal(delivery.principal) !== undefined
      ? delivery.payload
      : undefined;
  }

  async function deliverOne(delivery: PendingDelivery): Promise<void> {
    if (closed || deps.store.isClosed()) {
      return;
    }

    const currentNow = now();
    const nowIso = currentNow.toISOString();

    if (delivery.expiresAt <= nowIso) {
      deps.store.recordDeliveryOutcome({
        id: delivery.id,
        status: 'expired',
        attempts: delivery.attempts,
        nextAttemptAt: nowIso,
        lastError: 'Notification expired before delivery',
        now: nowIso,
      });

      return;
    }

    const authorizedPayload = authorizeAndPreparePayload(delivery);
    if (!authorizedPayload) {
      deps.store.recordDeliveryOutcome({
        id: delivery.id,
        status: 'resolved',
        attempts: delivery.attempts,
        nextAttemptAt: nowIso,
        lastError: 'Principal no longer authorized or subscribed',
        now: nowIso,
      });

      return;
    }

    if (deps.isRelevant) {
      const relevant = await deps.isRelevant(delivery.logicalId).catch(() => true);
      if (closed || deps.store.isClosed()) {
        return;
      }

      if (!relevant) {
        deps.store.markResolved(delivery.logicalId, nowIso);

        return;
      }
    }

    const ttlSeconds = Math.max(
      60,
      Math.floor((Date.parse(delivery.expiresAt) - currentNow.getTime()) / 1000),
    );
    const outcome = await deps.transport.send({
      vapid: deps.vapid,
      subscription: {
        endpoint: delivery.endpoint,
        keys: { p256dh: delivery.p256dh, auth: delivery.auth },
      },
      payload: authorizedPayload,
      ttlSeconds,
      topic: authorizedPayload.tag,
      urgency:
        delivery.category === 'agent-attention' || delivery.category === 'automation-attention'
          ? 'high'
          : 'normal',
    });

    if (closed || deps.store.isClosed()) {
      return;
    }

    const attempts = delivery.attempts + 1;
    switch (outcome.kind) {
      case 'delivered':
        deps.store.recordDeliveryOutcome({
          id: delivery.id,
          status: 'delivered',
          attempts,
          nextAttemptAt: nowIso,
          now: nowIso,
        });
        deps.store.touchSubscriptionUsed(delivery.subscriptionId, nowIso);
        break;

      case 'expired':
        deps.store.recordDeliveryOutcome({
          id: delivery.id,
          status: 'expired',
          attempts,
          nextAttemptAt: nowIso,
          lastError: `HTTP ${String(outcome.statusCode)}`,
          now: nowIso,
        });
        deps.store.deleteSubscriptionById(delivery.subscriptionId);
        break;

      case 'permanent':
        deps.store.recordDeliveryOutcome({
          id: delivery.id,
          status: 'failed',
          attempts,
          nextAttemptAt: nowIso,
          lastError: outcome.reason,
          now: nowIso,
        });
        deps.onWarn?.('Permanent Web Push delivery failure', {
          logicalId: delivery.logicalId,
          reason: outcome.reason,
        });
        break;

      case 'throttled':
      case 'transient': {
        if (attempts >= MAX_ATTEMPTS) {
          deps.store.recordDeliveryOutcome({
            id: delivery.id,
            status: 'failed',
            attempts,
            nextAttemptAt: nowIso,
            lastError:
              outcome.kind === 'throttled' ? 'Push service throttled (429)' : outcome.reason,
            now: nowIso,
          });
          break;
        }

        const nextAttemptAt = computeNextRetry(
          attempts,
          outcome.kind === 'throttled' ? outcome.retryAfterSeconds : undefined,
        );
        deps.store.recordDeliveryOutcome({
          id: delivery.id,
          status: 'pending',
          attempts,
          nextAttemptAt,
          lastError: outcome.kind === 'throttled' ? 'Push service throttled (429)' : outcome.reason,
          now: nowIso,
        });
        break;
      }
    }
  }

  async function runDrain(): Promise<void> {
    if (closed || deps.store.isClosed()) {
      return;
    }

    if (draining) {
      drainAgain = true;

      return activeDrain;
    }

    draining = true;
    activeDrain = (async () => {
      try {
        do {
          drainAgain = false;
          if (closed || deps.store.isClosed()) {
            break;
          }

          const current = now();
          const due = deps.store.claimDueDeliveries(current.toISOString(), CONCURRENCY_LIMIT * 2);
          if (due.length === 0) {
            break;
          }

          for (
            let i = 0;
            i < due.length && !closed && !deps.store.isClosed();
            i += CONCURRENCY_LIMIT
          ) {
            const batch = due.slice(i, i + CONCURRENCY_LIMIT);
            await Promise.all(
              batch.map((item) =>
                deliverOne(item).catch((error: unknown) => {
                  deps.onWarn?.('Unexpected error during push delivery', {
                    err: error,
                    deliveryId: item.id,
                  });
                }),
              ),
            );
          }
        } while (drainAgain && !closed && !deps.store.isClosed());

        if (!closed && !deps.store.isClosed()) {
          const cutoff = new Date(now().getTime() - RETENTION_MS).toISOString();
          deps.store.prune(cutoff);
        }
      } finally {
        draining = false;
        activeDrain = undefined;
      }
    })();

    return activeDrain;
  }

  return {
    enqueueAndDeliver(principal, decision) {
      if (closed || deps.store.isClosed()) {
        return;
      }

      if (!shouldDeliverToPrincipal(deps.store, principal, decision.category)) {
        return;
      }

      const current = now();
      const createdAt = current.toISOString();

      if (
        decision.dedupePrefix &&
        deps.store.hasUnresolvedNotification(principal, decision.dedupePrefix, createdAt)
      ) {
        return;
      }

      const expiresAt = new Date(current.getTime() + decision.ttlSeconds * 1000).toISOString();
      const count = deps.store.enqueueNotification({
        logicalId: decision.logicalId,
        principal,
        category: decision.category,
        payload: decision.payload,
        context: decision.context,
        createdAt,
        expiresAt,
      });

      if (count > 0) {
        void runDrain();
      }
    },

    resolvePrefix(logicalIdPrefix, exceptLogicalIdPrefix) {
      if (closed || deps.store.isClosed()) {
        return;
      }

      deps.store.markResolvedByPrefix(logicalIdPrefix, now().toISOString(), exceptLogicalIdPrefix);
    },

    drainDue: runDrain,

    async close() {
      closed = true;
      await activeDrain?.catch(() => undefined);
    },
  };
}
