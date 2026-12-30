import type { PushTransport, VapidIdentity } from './channels/web-push';
import { renderNotificationMessage } from './messages';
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

export type RelevanceResult = 'active' | 'resolved' | 'unknown';

export interface NotificationDeliveryWorker {
  enqueueAndDeliver(principal: string, decision: NotificationDecision): void;
  resolvePrefix(logicalIdPrefix: string, exceptLogicalIdPrefixes?: readonly string[]): void;
  drainDue(): Promise<void>;
  close(): Promise<void>;
}

export function createDeliveryWorker(deps: {
  readonly store: NotificationStore;
  readonly transport: PushTransport;
  readonly vapid: VapidIdentity;
  readonly authz: NotificationAuthorizationDependencies;
  readonly checkRelevance?: (logicalId: string) => Promise<RelevanceResult>;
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

    const locale = deps.store.getPreferences(delivery.principal).locale ?? 'en';
    const basePayload = delivery.meta
      ? { ...delivery.payload, ...renderNotificationMessage(delivery.meta, locale) }
      : delivery.payload;

    const { specId, sessionId, cause } = delivery.context;
    if (sessionId) {
      if (!canPrincipalViewSession(deps.authz, delivery.principal, sessionId, specId)) {
        return undefined;
      }

      return basePayload;
    }

    if (specId) {
      const access = canPrincipalViewSpec(deps.authz, delivery.principal, specId);
      if (!access.allowed) {
        return undefined;
      }

      if (cause === 'provider-limit' && !access.canViewProviderLimits) {
        return redactProviderLimitPayload(basePayload, delivery.meta, locale);
      }

      return basePayload;
    }

    return deps.authz.authorizePrincipal(delivery.principal) !== undefined
      ? basePayload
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

    if (deps.checkRelevance) {
      const relevance = await deps
        .checkRelevance(delivery.logicalId)
        .catch(() => 'unknown' as const);
      if (closed || deps.store.isClosed()) {
        return;
      }

      if (relevance === 'resolved') {
        deps.store.markResolved(delivery.logicalId, nowIso);

        return;
      }

      if (relevance === 'unknown') {
        const attempts = delivery.attempts + 1;
        if (attempts >= MAX_ATTEMPTS) {
          deps.store.recordDeliveryOutcome({
            id: delivery.id,
            status: 'failed',
            attempts,
            nextAttemptAt: nowIso,
            lastError: 'Relevance check unavailable',
            now: nowIso,
          });
        } else {
          deps.store.recordDeliveryOutcome({
            id: delivery.id,
            status: 'pending',
            attempts,
            nextAttemptAt: computeNextRetry(attempts),
            lastError: 'Relevance check unavailable',
            now: nowIso,
          });
        }

        return;
      }
    }

    const revalidateForDispatch = () => {
      if (closed || deps.store.isClosed()) {
        return undefined;
      }

      if (
        !deps.store.isDeliveryStillPendingAndOwned(
          delivery.id,
          delivery.subscriptionId,
          delivery.principal,
        )
      ) {
        return undefined;
      }

      return authorizeAndPreparePayload(delivery);
    };

    const initialPayload = revalidateForDispatch();
    if (!initialPayload) {
      return;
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
      payload: initialPayload,
      ttlSeconds,
      topic: initialPayload.tag,
      urgency:
        delivery.category === 'agent-attention' || delivery.category === 'automation-attention'
          ? 'high'
          : 'normal',
      beforeDispatch: revalidateForDispatch,
    });

    // Always record the outcome of an already-started network send unless the DB itself was closed.
    if (deps.store.isClosed()) {
      return;
    }

    const recordIso = now().toISOString();
    const attempts = delivery.attempts + 1;
    switch (outcome.kind) {
      case 'aborted':
        if (
          deps.store.isDeliveryStillPendingAndOwned(
            delivery.id,
            delivery.subscriptionId,
            delivery.principal,
          ) &&
          !authorizeAndPreparePayload(delivery)
        ) {
          deps.store.recordDeliveryOutcome({
            id: delivery.id,
            status: 'resolved',
            attempts: delivery.attempts,
            nextAttemptAt: recordIso,
            lastError: 'Principal no longer authorized or subscribed before dispatch',
            now: recordIso,
          });
        }

        break;

      case 'delivered':
        deps.store.recordDeliveryOutcome({
          id: delivery.id,
          status: 'delivered',
          attempts,
          nextAttemptAt: recordIso,
          now: recordIso,
        });
        deps.store.touchSubscriptionUsed(delivery.subscriptionId, recordIso);
        break;

      case 'expired':
        deps.store.recordDeliveryOutcome({
          id: delivery.id,
          status: 'expired',
          attempts,
          nextAttemptAt: recordIso,
          lastError: `HTTP ${String(outcome.statusCode)}`,
          now: recordIso,
        });
        deps.store.deleteSubscriptionById(delivery.subscriptionId);
        break;

      case 'permanent':
        deps.store.recordDeliveryOutcome({
          id: delivery.id,
          status: 'failed',
          attempts,
          nextAttemptAt: recordIso,
          lastError: outcome.reason,
          now: recordIso,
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
            nextAttemptAt: recordIso,
            lastError:
              outcome.kind === 'throttled' ? 'Push service throttled (429)' : outcome.reason,
            now: recordIso,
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
          now: recordIso,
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
        meta: decision.meta,
        createdAt,
        expiresAt,
      });

      if (count > 0) {
        void runDrain();
      }
    },

    resolvePrefix(logicalIdPrefix, exceptLogicalIdPrefixes) {
      if (closed || deps.store.isClosed()) {
        return;
      }

      deps.store.markResolvedByPrefix(
        logicalIdPrefix,
        now().toISOString(),
        exceptLogicalIdPrefixes,
      );
    },

    drainDue: runDrain,

    async close() {
      closed = true;
      await activeDrain?.catch(() => undefined);
    },
  };
}
