import { createHash, randomUUID } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

import {
  DEFAULT_NOTIFICATION_PREFERENCES,
  type NotificationCategory,
  type NotificationLocale,
  type NotificationPreferences,
  type PushSubscriptionDevice,
  type WebPushPayload,
} from '@nevo/specflow-contracts/notifications';

import type { VapidIdentity } from './channels/web-push';
import type { NotificationRenderMeta } from './messages';

export interface StoredPushSubscription {
  readonly id: string;
  readonly principal: string;
  readonly endpoint: string;
  readonly p256dh: string;
  readonly auth: string;
  readonly label: string;
  readonly createdAt: string;
  readonly lastUsedAt?: string;
}

export interface NotificationResourceContext {
  readonly specId?: string;
  readonly sessionId?: string;
  readonly cause?: string;
}

export type DeliveryStatus = 'pending' | 'delivered' | 'failed' | 'expired' | 'resolved';

export interface PendingDelivery {
  readonly id: string;
  readonly logicalId: string;
  readonly principal: string;
  readonly subscriptionId: string;
  readonly endpoint: string;
  readonly p256dh: string;
  readonly auth: string;
  readonly category: NotificationCategory;
  readonly payload: WebPushPayload;
  readonly context: NotificationResourceContext;
  readonly meta?: NotificationRenderMeta;
  readonly attempts: number;
  readonly expiresAt: string;
}

export interface NotificationInput {
  readonly logicalId: string;
  readonly principal: string;
  readonly category: NotificationCategory;
  readonly payload: WebPushPayload;
  readonly context?: NotificationResourceContext;
  readonly meta?: NotificationRenderMeta;
  readonly expiresAt: string;
  readonly createdAt: string;
}

export interface NotificationStore {
  getOrCreateVapidIdentity(
    subject: string,
    generate: () => { readonly publicKey: string; readonly privateKey: string },
    now: string,
  ): VapidIdentity;
  getPreferences(principal: string): NotificationPreferences;
  setPreferences(principal: string, prefs: NotificationPreferences, now: string): void;
  listSubscriptions(principal: string): PushSubscriptionDevice[];
  listActiveSubscriptionsForPrincipal(principal: string): StoredPushSubscription[];
  listAllSubscribedPrincipals(): string[];
  hasAnySubscription(principal: string): boolean;
  upsertSubscription(input: {
    readonly principal: string;
    readonly endpoint: string;
    readonly p256dh: string;
    readonly auth: string;
    readonly label: string;
    readonly now: string;
  }): PushSubscriptionDevice;
  deleteSubscription(principal: string, subscriptionId: string): boolean;
  deleteSubscriptionById(subscriptionId: string): void;
  touchSubscriptionUsed(subscriptionId: string, now: string): void;
  hasUnresolvedNotification(principal: string, logicalIdPrefix: string, now: string): boolean;
  isDeliveryStillPendingAndOwned(
    deliveryId: string,
    subscriptionId: string,
    principal: string,
  ): boolean;
  enqueueNotification(input: NotificationInput): number;
  markResolved(logicalId: string, now: string): void;
  markResolvedByPrefix(
    logicalIdPrefix: string,
    now: string,
    exceptLogicalIdPrefixes?: readonly string[],
  ): void;
  claimDueDeliveries(now: string, limit: number): PendingDelivery[];
  recordDeliveryOutcome(input: {
    readonly id: string;
    readonly status: Exclude<DeliveryStatus, 'pending'> | 'pending';
    readonly attempts: number;
    readonly nextAttemptAt: string;
    readonly lastError?: string;
    readonly now: string;
  }): void;
  getBaselineAt(): string | undefined;
  setBaselineAtIfAbsent(now: string): string;
  prune(olderThanIso: string): number;
  isClosed(): boolean;
  close(): void;
}

const hashEndpoint = (endpoint: string): string =>
  createHash('sha256').update(endpoint).digest('hex');

export function createNotificationStore(dbPath: string): NotificationStore {
  if (dbPath !== ':memory:') {
    mkdirSync(dirname(dbPath), { recursive: true });
  }

  const db = new DatabaseSync(dbPath);
  let closed = false;
  db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;');
  db.exec(`
    CREATE TABLE IF NOT EXISTS metadata (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS vapid_keys (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      public_key TEXT NOT NULL,
      private_key TEXT NOT NULL,
      created_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS preferences (
      principal TEXT PRIMARY KEY,
      agent_attention INTEGER NOT NULL,
      automation_attention INTEGER NOT NULL,
      manual_step_finished INTEGER NOT NULL,
      automation_completed INTEGER NOT NULL,
      locale TEXT NOT NULL DEFAULT 'en',
      updated_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS subscriptions (
      id TEXT PRIMARY KEY,
      principal TEXT NOT NULL,
      endpoint TEXT NOT NULL,
      endpoint_hash TEXT NOT NULL UNIQUE,
      p256dh TEXT NOT NULL,
      auth TEXT NOT NULL,
      label TEXT NOT NULL,
      created_at TEXT NOT NULL,
      last_used_at TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_subscriptions_principal ON subscriptions(principal);
    CREATE TABLE IF NOT EXISTS notifications (
      logical_id TEXT NOT NULL,
      principal TEXT NOT NULL,
      category TEXT NOT NULL,
      payload_json TEXT NOT NULL,
      context_json TEXT NOT NULL DEFAULT '{}',
      meta_json TEXT,
      created_at TEXT NOT NULL,
      expires_at TEXT NOT NULL,
      resolved_at TEXT,
      PRIMARY KEY (logical_id, principal)
    );
    CREATE TABLE IF NOT EXISTS deliveries (
      id TEXT PRIMARY KEY,
      logical_id TEXT NOT NULL,
      principal TEXT NOT NULL,
      subscription_id TEXT NOT NULL,
      status TEXT NOT NULL,
      attempts INTEGER NOT NULL,
      next_attempt_at TEXT NOT NULL,
      last_error TEXT,
      updated_at TEXT NOT NULL,
      UNIQUE(logical_id, principal, subscription_id),
      FOREIGN KEY (logical_id, principal) REFERENCES notifications(logical_id, principal) ON DELETE CASCADE,
      FOREIGN KEY (subscription_id) REFERENCES subscriptions(id) ON DELETE CASCADE
    );
    CREATE INDEX IF NOT EXISTS idx_deliveries_due ON deliveries(status, next_attempt_at);
  `);

  // Migrate older databases created before context_json, meta_json, or preferences.locale.
  const notifCols = db.prepare('PRAGMA table_info(notifications)').all() as { name: string }[];
  if (!notifCols.some((c) => c.name === 'context_json')) {
    db.exec("ALTER TABLE notifications ADD COLUMN context_json TEXT NOT NULL DEFAULT '{}'");
  }

  if (!notifCols.some((c) => c.name === 'meta_json')) {
    db.exec('ALTER TABLE notifications ADD COLUMN meta_json TEXT');
  }

  const prefCols = db.prepare('PRAGMA table_info(preferences)').all() as { name: string }[];
  if (!prefCols.some((c) => c.name === 'locale')) {
    db.exec("ALTER TABLE preferences ADD COLUMN locale TEXT NOT NULL DEFAULT 'en'");
  }

  function transaction<T>(fn: () => T): T {
    db.exec('BEGIN IMMEDIATE');
    try {
      const result = fn();
      db.exec('COMMIT');

      return result;
    } catch (error) {
      db.exec('ROLLBACK');

      throw error;
    }
  }

  return {
    getOrCreateVapidIdentity(subject, generate, now) {
      return transaction(() => {
        const existing = db
          .prepare('SELECT public_key, private_key FROM vapid_keys WHERE id = 1')
          .get() as { public_key: string; private_key: string } | undefined;
        if (existing) {
          return {
            subject,
            publicKey: existing.public_key,
            privateKey: existing.private_key,
          };
        }

        const keys = generate();
        db.prepare(
          'INSERT INTO vapid_keys (id, public_key, private_key, created_at) VALUES (1, ?, ?, ?)',
        ).run(keys.publicKey, keys.privateKey, now);

        return { subject, publicKey: keys.publicKey, privateKey: keys.privateKey };
      });
    },

    getPreferences(principal) {
      const row = db
        .prepare(
          'SELECT agent_attention, automation_attention, manual_step_finished, automation_completed, locale FROM preferences WHERE principal = ?',
        )
        .get(principal) as
        | {
            agent_attention: number;
            automation_attention: number;
            manual_step_finished: number;
            automation_completed: number;
            locale: string;
          }
        | undefined;
      if (!row) {
        return { ...DEFAULT_NOTIFICATION_PREFERENCES };
      }

      const locale: NotificationLocale = row.locale === 'pl' ? 'pl' : 'en';

      return {
        agentAttention: row.agent_attention === 1,
        automationAttention: row.automation_attention === 1,
        manualStepFinished: row.manual_step_finished === 1,
        automationCompleted: row.automation_completed === 1,
        locale,
      };
    },

    setPreferences(principal, prefs, now) {
      const existing = db
        .prepare('SELECT locale FROM preferences WHERE principal = ?')
        .get(principal) as { locale: string } | undefined;
      const locale: NotificationLocale =
        prefs.locale === 'pl' || prefs.locale === 'en'
          ? prefs.locale
          : existing?.locale === 'pl'
            ? 'pl'
            : 'en';

      db.prepare(
        `INSERT INTO preferences (
          principal, agent_attention, automation_attention, manual_step_finished, automation_completed, locale, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(principal) DO UPDATE SET
          agent_attention = excluded.agent_attention,
          automation_attention = excluded.automation_attention,
          manual_step_finished = excluded.manual_step_finished,
          automation_completed = excluded.automation_completed,
          locale = excluded.locale,
          updated_at = excluded.updated_at`,
      ).run(
        principal,
        prefs.agentAttention ? 1 : 0,
        prefs.automationAttention ? 1 : 0,
        prefs.manualStepFinished ? 1 : 0,
        prefs.automationCompleted ? 1 : 0,
        locale,
        now,
      );
    },

    listSubscriptions(principal) {
      const rows = db
        .prepare(
          'SELECT id, label, created_at, last_used_at FROM subscriptions WHERE principal = ? ORDER BY created_at DESC',
        )
        .all(principal) as {
        id: string;
        label: string;
        created_at: string;
        last_used_at: string | null;
      }[];

      return rows.map((row) => ({
        id: row.id,
        label: row.label,
        createdAt: row.created_at,
        ...(row.last_used_at ? { lastUsedAt: row.last_used_at } : {}),
      }));
    },

    listActiveSubscriptionsForPrincipal(principal) {
      const rows = db
        .prepare(
          'SELECT id, principal, endpoint, p256dh, auth, label, created_at, last_used_at FROM subscriptions WHERE principal = ? ORDER BY created_at DESC',
        )
        .all(principal) as {
        id: string;
        principal: string;
        endpoint: string;
        p256dh: string;
        auth: string;
        label: string;
        created_at: string;
        last_used_at: string | null;
      }[];

      return rows.map((row) => ({
        id: row.id,
        principal: row.principal,
        endpoint: row.endpoint,
        p256dh: row.p256dh,
        auth: row.auth,
        label: row.label,
        createdAt: row.created_at,
        ...(row.last_used_at ? { lastUsedAt: row.last_used_at } : {}),
      }));
    },

    listAllSubscribedPrincipals() {
      const rows = db.prepare('SELECT DISTINCT principal FROM subscriptions').all() as {
        principal: string;
      }[];

      return rows.map((row) => row.principal);
    },

    hasAnySubscription(principal) {
      const row = db
        .prepare('SELECT 1 AS ok FROM subscriptions WHERE principal = ? LIMIT 1')
        .get(principal) as { ok: number } | undefined;

      return row !== undefined;
    },

    upsertSubscription({ principal, endpoint, p256dh, auth, label, now }) {
      const endpointHash = hashEndpoint(endpoint);

      return transaction(() => {
        const existing = db
          .prepare(
            'SELECT id, principal, created_at, last_used_at FROM subscriptions WHERE endpoint_hash = ?',
          )
          .get(endpointHash) as
          | { id: string; principal: string; created_at: string; last_used_at: string | null }
          | undefined;

        if (existing) {
          if (existing.principal === principal) {
            db.prepare(
              'UPDATE subscriptions SET endpoint = ?, p256dh = ?, auth = ?, label = ? WHERE id = ?',
            ).run(endpoint, p256dh, auth, label, existing.id);

            return {
              id: existing.id,
              label,
              createdAt: existing.created_at,
              ...(existing.last_used_at ? { lastUsedAt: existing.last_used_at } : {}),
            };
          }

          // Never allow the same browser endpoint to belong to two principals or retain prior deliveries.
          db.prepare('DELETE FROM subscriptions WHERE id = ?').run(existing.id);
        }

        const id = randomUUID();
        db.prepare(
          'INSERT INTO subscriptions (id, principal, endpoint, endpoint_hash, p256dh, auth, label, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
        ).run(id, principal, endpoint, endpointHash, p256dh, auth, label, now);

        return {
          id,
          label,
          createdAt: now,
        };
      });
    },

    deleteSubscription(principal, subscriptionId) {
      const result = db
        .prepare('DELETE FROM subscriptions WHERE id = ? AND principal = ?')
        .run(subscriptionId, principal);

      return result.changes > 0;
    },

    deleteSubscriptionById(subscriptionId) {
      db.prepare('DELETE FROM subscriptions WHERE id = ?').run(subscriptionId);
    },

    touchSubscriptionUsed(subscriptionId, now) {
      db.prepare('UPDATE subscriptions SET last_used_at = ? WHERE id = ?').run(now, subscriptionId);
    },

    hasUnresolvedNotification(principal, logicalIdPrefix, now) {
      const row = db
        .prepare(
          'SELECT 1 AS ok FROM notifications WHERE principal = ? AND logical_id LIKE ? AND resolved_at IS NULL AND expires_at > ? LIMIT 1',
        )
        .get(principal, `${logicalIdPrefix}%`, now) as { ok: number } | undefined;

      return row !== undefined;
    },

    isDeliveryStillPendingAndOwned(deliveryId, subscriptionId, principal) {
      const row = db
        .prepare(
          `SELECT 1 AS ok
           FROM deliveries d
           JOIN subscriptions s ON s.id = d.subscription_id
           JOIN notifications n ON n.logical_id = d.logical_id AND n.principal = d.principal
           WHERE d.id = ?
             AND d.subscription_id = ?
             AND d.principal = ?
             AND s.principal = ?
             AND d.status = 'pending'
             AND n.resolved_at IS NULL
           LIMIT 1`,
        )
        .get(deliveryId, subscriptionId, principal, principal) as { ok: number } | undefined;

      return row !== undefined;
    },

    enqueueNotification(input) {
      return transaction(() => {
        const inserted = db
          .prepare(
            'INSERT OR IGNORE INTO notifications (logical_id, principal, category, payload_json, context_json, meta_json, created_at, expires_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
          )
          .run(
            input.logicalId,
            input.principal,
            input.category,
            JSON.stringify(input.payload),
            JSON.stringify(input.context ?? {}),
            input.meta ? JSON.stringify(input.meta) : null,
            input.createdAt,
            input.expiresAt,
          );

        if (inserted.changes === 0) {
          return 0;
        }

        const subs = db
          .prepare('SELECT id FROM subscriptions WHERE principal = ?')
          .all(input.principal) as { id: string }[];

        let created = 0;
        const insertDelivery = db.prepare(
          "INSERT OR IGNORE INTO deliveries (id, logical_id, principal, subscription_id, status, attempts, next_attempt_at, updated_at) VALUES (?, ?, ?, ?, 'pending', 0, ?, ?)",
        );
        for (const sub of subs) {
          const res = insertDelivery.run(
            randomUUID(),
            input.logicalId,
            input.principal,
            sub.id,
            input.createdAt,
            input.createdAt,
          );
          if (res.changes > 0) {
            created++;
          }
        }

        return created;
      });
    },

    markResolved(logicalId, now) {
      transaction(() => {
        db.prepare(
          'UPDATE notifications SET resolved_at = ? WHERE logical_id = ? AND resolved_at IS NULL',
        ).run(now, logicalId);
        db.prepare(
          "UPDATE deliveries SET status = 'resolved', updated_at = ? WHERE logical_id = ? AND status = 'pending'",
        ).run(now, logicalId);
      });
    },

    markResolvedByPrefix(logicalIdPrefix, now, exceptLogicalIdPrefixes) {
      transaction(() => {
        const exclusions = (exceptLogicalIdPrefixes ?? []).filter((p) => p.length > 0);
        if (exclusions.length > 0) {
          const notLikeClauses = exclusions.map(() => 'logical_id NOT LIKE ?').join(' AND ');
          const args = [`${logicalIdPrefix}%`, ...exclusions.map((p) => `${p}%`)];
          db.prepare(
            `UPDATE notifications SET resolved_at = ? WHERE logical_id LIKE ? AND ${notLikeClauses} AND resolved_at IS NULL`,
          ).run(now, ...args);
          db.prepare(
            `UPDATE deliveries SET status = 'resolved', updated_at = ? WHERE logical_id LIKE ? AND ${notLikeClauses} AND status = 'pending'`,
          ).run(now, ...args);
        } else {
          db.prepare(
            'UPDATE notifications SET resolved_at = ? WHERE logical_id LIKE ? AND resolved_at IS NULL',
          ).run(now, `${logicalIdPrefix}%`);
          db.prepare(
            "UPDATE deliveries SET status = 'resolved', updated_at = ? WHERE logical_id LIKE ? AND status = 'pending'",
          ).run(now, `${logicalIdPrefix}%`);
        }
      });
    },

    claimDueDeliveries(now, limit) {
      const rows = db
        .prepare(
          `SELECT
             d.id, d.logical_id, d.principal, d.subscription_id, d.attempts,
             s.endpoint, s.p256dh, s.auth,
             n.category, n.payload_json, n.context_json, n.meta_json, n.expires_at
           FROM deliveries d
           JOIN notifications n ON n.logical_id = d.logical_id AND n.principal = d.principal
           JOIN subscriptions s ON s.id = d.subscription_id
           WHERE d.status = 'pending'
             AND d.next_attempt_at <= ?
             AND n.resolved_at IS NULL
           ORDER BY d.next_attempt_at ASC
           LIMIT ?`,
        )
        .all(now, limit) as {
        id: string;
        logical_id: string;
        principal: string;
        subscription_id: string;
        attempts: number;
        endpoint: string;
        p256dh: string;
        auth: string;
        category: NotificationCategory;
        payload_json: string;
        context_json: string;
        meta_json: string | null;
        expires_at: string;
      }[];

      return rows.map((row) => ({
        id: row.id,
        logicalId: row.logical_id,
        principal: row.principal,
        subscriptionId: row.subscription_id,
        endpoint: row.endpoint,
        p256dh: row.p256dh,
        auth: row.auth,
        category: row.category,
        payload: JSON.parse(row.payload_json) as WebPushPayload,
        context: JSON.parse(row.context_json) as NotificationResourceContext,
        ...(row.meta_json ? { meta: JSON.parse(row.meta_json) as NotificationRenderMeta } : {}),
        attempts: row.attempts,
        expiresAt: row.expires_at,
      }));
    },

    recordDeliveryOutcome({ id, status, attempts, nextAttemptAt, lastError, now }) {
      db.prepare(
        'UPDATE deliveries SET status = ?, attempts = ?, next_attempt_at = ?, last_error = ?, updated_at = ? WHERE id = ?',
      ).run(status, attempts, nextAttemptAt, lastError ?? null, now, id);
    },

    getBaselineAt() {
      const row = db.prepare("SELECT value FROM metadata WHERE key = 'baseline_at'").get() as
        { value: string } | undefined;

      return row?.value;
    },

    setBaselineAtIfAbsent(now) {
      db.prepare("INSERT OR IGNORE INTO metadata (key, value) VALUES ('baseline_at', ?)").run(now);

      return this.getBaselineAt() ?? now;
    },

    prune(olderThanIso) {
      const res = db
        .prepare(
          "DELETE FROM notifications WHERE created_at < ? AND (resolved_at IS NOT NULL OR expires_at < ? OR NOT EXISTS (SELECT 1 FROM deliveries d WHERE d.logical_id = notifications.logical_id AND d.principal = notifications.principal AND d.status = 'pending'))",
        )
        .run(olderThanIso, olderThanIso);

      return Number(res.changes);
    },

    isClosed() {
      return closed;
    },

    close() {
      if (!closed) {
        closed = true;
        db.close();
      }
    },
  };
}
