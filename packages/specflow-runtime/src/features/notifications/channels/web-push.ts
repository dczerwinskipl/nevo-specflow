import type { WebPushPayload } from '@nevo/specflow-contracts/notifications';
import * as webpush from 'web-push';

import { assertSafePushDestination, createPinnedPushAgent } from '../ssrf';

export interface PushSubscriptionTarget {
  readonly endpoint: string;
  readonly keys: {
    readonly p256dh: string;
    readonly auth: string;
  };
}

export interface VapidIdentity {
  readonly subject: string;
  readonly publicKey: string;
  readonly privateKey: string;
}

export type PushDeliveryOutcome =
  | { readonly kind: 'delivered' }
  | { readonly kind: 'aborted' }
  | { readonly kind: 'expired'; readonly statusCode: number }
  | { readonly kind: 'throttled'; readonly retryAfterSeconds?: number }
  | { readonly kind: 'transient'; readonly reason: string }
  | { readonly kind: 'permanent'; readonly reason: string };

export interface PushTransport {
  send(input: {
    readonly vapid: VapidIdentity;
    readonly subscription: PushSubscriptionTarget;
    readonly payload: WebPushPayload;
    readonly ttlSeconds: number;
    readonly topic?: string;
    readonly urgency?: 'very-low' | 'low' | 'normal' | 'high';
    /** Invoked after async destination/DNS checks, immediately before the outbound HTTP request. */
    readonly beforeDispatch?: () => WebPushPayload | undefined;
  }): Promise<PushDeliveryOutcome>;
}

const TOPIC_SANITIZE_RE = /[^A-Za-z0-9_-]/gu;

export function sanitizePushTopic(tag: string): string {
  return tag.replace(TOPIC_SANITIZE_RE, '_').slice(0, 32) || 'nevo';
}

export function generateVapidKeys(): { readonly publicKey: string; readonly privateKey: string } {
  return webpush.generateVAPIDKeys();
}

export function createWebPushTransport(options?: {
  readonly timeoutMs?: number;
  readonly verifyDestination?: (endpoint: string) => Promise<void>;
}): PushTransport {
  const timeout = options?.timeoutMs ?? 10_000;
  const verifyDestination = options?.verifyDestination ?? assertSafePushDestination;
  const agent = createPinnedPushAgent();

  return {
    async send({ vapid, subscription, payload, ttlSeconds, topic, urgency, beforeDispatch }) {
      try {
        await verifyDestination(subscription.endpoint);
      } catch (error) {
        return {
          kind: 'permanent',
          reason: error instanceof Error ? error.message : 'Invalid push destination',
        };
      }

      const finalPayload = beforeDispatch ? beforeDispatch() : payload;
      if (!finalPayload) {
        return { kind: 'aborted' };
      }

      try {
        await webpush.sendNotification(
          {
            endpoint: subscription.endpoint,
            keys: subscription.keys,
          },
          JSON.stringify(finalPayload),
          {
            TTL: ttlSeconds,
            timeout,
            agent,
            ...(topic ? { topic: sanitizePushTopic(topic) } : {}),
            ...(urgency ? { urgency } : {}),
            vapidDetails: {
              subject: vapid.subject,
              publicKey: vapid.publicKey,
              privateKey: vapid.privateKey,
            },
          },
        );

        return { kind: 'delivered' };
      } catch (error) {
        const statusCode =
          typeof error === 'object' && error !== null && 'statusCode' in error
            ? Number((error as { statusCode?: unknown }).statusCode)
            : undefined;

        if (statusCode === 404 || statusCode === 410) {
          return { kind: 'expired', statusCode };
        }

        if (statusCode === 429) {
          const headers =
            typeof error === 'object' && error !== null && 'headers' in error
              ? (error as { headers?: Record<string, string | string[] | undefined> }).headers
              : undefined;
          const rawRetry = headers?.['retry-after'];
          const retryValue = Array.isArray(rawRetry) ? rawRetry[0] : rawRetry;
          const parsed = retryValue !== undefined ? Number(retryValue) : NaN;

          return {
            kind: 'throttled',
            ...(Number.isFinite(parsed) && parsed > 0 ? { retryAfterSeconds: parsed } : {}),
          };
        }

        if (statusCode !== undefined && statusCode >= 400 && statusCode < 500) {
          return {
            kind: 'permanent',
            reason: `Push service rejected request with HTTP ${String(statusCode)}`,
          };
        }

        return {
          kind: 'transient',
          reason:
            statusCode !== undefined
              ? `Push service returned HTTP ${String(statusCode)}`
              : error instanceof Error
                ? error.message
                : 'Push network error',
        };
      }
    },
  };
}
