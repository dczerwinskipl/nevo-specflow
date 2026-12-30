import type { PushTransport, VapidIdentity } from './channels/web-push';
import type { NotificationDecision } from './policy';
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
  drainDue(): Promise<void>;
  close(): void;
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

  function computeNextRetry(attempts: number, retryAfterSeconds?: number): string {
    const baseDelayMs =
      retryAfterSeconds !== undefined
        ? Math.min(Math.max(retryAfterSeconds, 5), 3600) * 1000
        : Math.min(15_000 * 2 ** Math.max(0, attempts - 1), 15 * 60 * 1000);
    const jitterMs = Math.floor(baseDelayMs * 0.2 * random());

    return new Date(now().getTime() + baseDelayMs + jitterMs).toISOString();
  }

  function isStillAuthorized(delivery: PendingDelivery): boolean {
    if (!shouldDeliverToPrincipal(deps.store, delivery.principal, delivery.category)) {
      return false;
    }

    const url = delivery.payload.url;
    const specMatch = /^\/specs\/([^/?#]+)/u.exec(url);
    if (specMatch) {
      const specId = decodeURIComponent(specMatch[1]!);

      return canPrincipalViewSpec(deps.authz, delivery.principal, specId).allowed;
    }

    const sessionMatch = /^\/sessions\/([^/?#]+)/u.exec(url);
    if (sessionMatch) {
      const sessionId = decodeURIComponent(sessionMatch[1]!);

      return canPrincipalViewSession(deps.authz, delivery.principal, sessionId);
    }

    return deps.authz.authorizePrincipal(delivery.principal) !== undefined;
  }

  async function deliverOne(delivery: PendingDelivery): Promise<void> {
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

    if (!isStillAuthorized(delivery)) {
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
      payload: delivery.payload,
      ttlSeconds,
      topic: delivery.payload.tag,
      urgency:
        delivery.category === 'agent-attention' || delivery.category === 'automation-attention'
          ? 'high'
          : 'normal',
    });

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

  async function drainDue(): Promise<void> {
    if (closed) {
      return;
    }

    if (draining) {
      drainAgain = true;

      return;
    }

    draining = true;
    try {
      do {
        drainAgain = false;
        const current = now();
        const due = deps.store.claimDueDeliveries(current.toISOString(), CONCURRENCY_LIMIT * 2);
        if (due.length === 0) {
          break;
        }

        for (let i = 0; i < due.length && !closed; i += CONCURRENCY_LIMIT) {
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
      } while (drainAgain && !closed);

      const cutoff = new Date(now().getTime() - RETENTION_MS).toISOString();
      deps.store.prune(cutoff);
    } finally {
      draining = false;
    }
  }

  return {
    enqueueAndDeliver(principal, decision) {
      if (closed) {
        return;
      }

      if (!shouldDeliverToPrincipal(deps.store, principal, decision.category)) {
        return;
      }

      const current = now();
      const createdAt = current.toISOString();
      const expiresAt = new Date(current.getTime() + decision.ttlSeconds * 1000).toISOString();
      const count = deps.store.enqueueNotification({
        logicalId: decision.logicalId,
        principal,
        category: decision.category,
        payload: decision.payload,
        createdAt,
        expiresAt,
      });

      if (count > 0) {
        void drainDue();
      }
    },

    drainDue,

    close() {
      closed = true;
    },
  };
}
