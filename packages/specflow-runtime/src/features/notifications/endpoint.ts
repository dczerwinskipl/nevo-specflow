import type { TypeBoxTypeProvider } from '@fastify/type-provider-typebox';
import { AuthenticationRequiredErrorResponseSchema } from '@nevo/specflow-contracts/authorization';
import {
  DEFAULT_NOTIFICATION_PREFERENCES,
  NotificationSettingsResponseSchema,
  RegisterPushSubscriptionRequestSchema,
  RegisterPushSubscriptionResponseSchema,
  SendTestNotificationRequestSchema,
  SendTestNotificationResponseSchema,
  UpdateNotificationSettingsRequestSchema,
  type PushSubscriptionDevice,
} from '@nevo/specflow-contracts/notifications';
import type { FastifyPluginCallback } from 'fastify';
import { Type } from 'typebox';

import { contractRef } from '../../server/shared-contracts';
import type { PushTransport, VapidIdentity } from './channels/web-push';
import { renderNotificationMessage } from './messages';
import { PushSubscriptionValidationError, validatePushSubscriptionInput } from './ssrf';
import type { NotificationStore } from './store';

export interface NotificationRoutesOptions {
  readonly notifications?: {
    readonly store: NotificationStore;
    readonly vapid: VapidIdentity;
    readonly transport: PushTransport;
    readonly now?: () => Date;
  };
}

const NotificationErrorSchema = Type.Object(
  {
    error: Type.String(),
    message: Type.String(),
  },
  { additionalProperties: false },
);

const SubscriptionParamsSchema = Type.Object(
  {
    id: Type.String({ minLength: 1, maxLength: 128 }),
  },
  { additionalProperties: false },
);

const DeleteSubscriptionResponseSchema = Type.Object(
  {
    deleted: Type.Boolean(),
  },
  { additionalProperties: false },
);

const authErrors = {
  401: contractRef(AuthenticationRequiredErrorResponseSchema),
} as const;

export const notificationsEndpoint: FastifyPluginCallback<NotificationRoutesOptions> = (
  app,
  options,
  done,
) => {
  const typed = app.withTypeProvider<TypeBoxTypeProvider>();
  const service = options.notifications;
  const now = service?.now ?? (() => new Date());

  typed.get(
    '/api/notifications/settings',
    {
      schema: {
        tags: ['Notifications'],
        summary: 'Read personal Web Push notification settings and registered devices',
        response: {
          200: NotificationSettingsResponseSchema,
          ...authErrors,
        },
      },
    },
    async (request, reply) => {
      reply.header('Cache-Control', 'no-store');
      request.authz.requireAccess();
      const { subject } = request.authz.readContext();

      if (!service) {
        return {
          available: false,
          preferences: { ...DEFAULT_NOTIFICATION_PREFERENCES },
          subscriptions: [],
        };
      }

      return {
        available: true,
        vapidPublicKey: service.vapid.publicKey,
        preferences: service.store.getPreferences(subject),
        subscriptions: service.store.listSubscriptions(subject),
      };
    },
  );

  typed.put(
    '/api/notifications/settings',
    {
      schema: {
        tags: ['Notifications'],
        summary: 'Update personal Web Push notification preferences',
        body: UpdateNotificationSettingsRequestSchema,
        response: {
          200: NotificationSettingsResponseSchema,
          ...authErrors,
          503: NotificationErrorSchema,
        },
      },
    },
    async (request, reply) => {
      reply.header('Cache-Control', 'no-store');
      request.authz.requireAccess();
      const { subject } = request.authz.readContext();

      if (!service) {
        return reply.code(503).send({
          error: 'notifications_unavailable',
          message: 'Web Push notifications are not available in this Runtime mode.',
        });
      }

      service.store.setPreferences(subject, request.body.preferences, now().toISOString());

      return {
        available: true,
        vapidPublicKey: service.vapid.publicKey,
        preferences: service.store.getPreferences(subject),
        subscriptions: service.store.listSubscriptions(subject),
      };
    },
  );

  typed.put(
    '/api/notifications/subscriptions',
    {
      schema: {
        tags: ['Notifications'],
        summary: 'Register or update a Web Push subscription for the current principal',
        body: RegisterPushSubscriptionRequestSchema,
        response: {
          200: RegisterPushSubscriptionResponseSchema,
          400: NotificationErrorSchema,
          ...authErrors,
          503: NotificationErrorSchema,
        },
      },
    },
    async (request, reply) => {
      reply.header('Cache-Control', 'no-store');
      request.authz.requireAccess();
      const { subject } = request.authz.readContext();

      if (!service) {
        return reply.code(503).send({
          error: 'notifications_unavailable',
          message: 'Web Push notifications are not available in this Runtime mode.',
        });
      }

      try {
        validatePushSubscriptionInput(request.body);
      } catch (error) {
        if (error instanceof PushSubscriptionValidationError) {
          return reply.code(400).send({
            error: 'invalid_subscription',
            message: error.message,
          });
        }

        throw error;
      }

      const trimmedLabel = request.body.label?.trim();
      const device: PushSubscriptionDevice = service.store.upsertSubscription({
        principal: subject,
        endpoint: request.body.endpoint,
        p256dh: request.body.keys.p256dh,
        auth: request.body.keys.auth,
        label: trimmedLabel && trimmedLabel.length > 0 ? trimmedLabel : 'Browser device',
        now: now().toISOString(),
      });

      return device;
    },
  );

  typed.delete(
    '/api/notifications/subscriptions/:id',
    {
      schema: {
        tags: ['Notifications'],
        summary: 'Remove a registered Web Push subscription owned by the current principal',
        params: SubscriptionParamsSchema,
        response: {
          200: DeleteSubscriptionResponseSchema,
          ...authErrors,
          404: NotificationErrorSchema,
          503: NotificationErrorSchema,
        },
      },
    },
    async (request, reply) => {
      reply.header('Cache-Control', 'no-store');
      request.authz.requireAccess();
      const { subject } = request.authz.readContext();

      if (!service) {
        return reply.code(503).send({
          error: 'notifications_unavailable',
          message: 'Web Push notifications are not available in this Runtime mode.',
        });
      }

      const deleted = service.store.deleteSubscription(subject, request.params.id);
      if (!deleted) {
        return reply.code(404).send({
          error: 'subscription_not_found',
          message: 'Push subscription was not found.',
        });
      }

      return { deleted: true };
    },
  );

  typed.post(
    '/api/notifications/test',
    {
      config: {
        rateLimit: {
          max: 5,
          timeWindow: 60_000,
        },
      },
      schema: {
        tags: ['Notifications'],
        summary: 'Send a test Web Push notification to the current principal',
        body: SendTestNotificationRequestSchema,
        response: {
          200: SendTestNotificationResponseSchema,
          ...authErrors,
          404: NotificationErrorSchema,
          503: NotificationErrorSchema,
        },
      },
    },
    async (request, reply) => {
      reply.header('Cache-Control', 'no-store');
      request.authz.requireAccess();
      const { subject } = request.authz.readContext();

      if (!service) {
        return reply.code(503).send({
          error: 'notifications_unavailable',
          message: 'Web Push notifications are not available in this Runtime mode.',
        });
      }

      const allSubs = service.store.listActiveSubscriptionsForPrincipal(subject);
      const targets = request.body.subscriptionId
        ? allSubs.filter((s) => s.id === request.body.subscriptionId)
        : allSubs;

      if (targets.length === 0) {
        return reply.code(404).send({
          error: 'subscription_not_found',
          message: 'No registered push subscription found for this account.',
        });
      }

      let sent = 0;
      let failed = 0;
      const timestamp = now().toISOString();
      const locale = request.body.locale ?? service.store.getPreferences(subject).locale ?? 'en';
      const testMessage = renderNotificationMessage({ kind: 'test' }, locale);
      for (const sub of targets) {
        const outcome = await service.transport.send({
          vapid: service.vapid,
          subscription: {
            endpoint: sub.endpoint,
            keys: { p256dh: sub.p256dh, auth: sub.auth },
          },
          payload: {
            v: 1,
            category: 'test',
            title: testMessage.title,
            body: testMessage.body,
            tag: `test:${sub.id}`,
            url: '/account/notifications',
          },
          ttlSeconds: 300,
          urgency: 'normal',
        });

        if (outcome.kind === 'delivered') {
          sent++;
          service.store.touchSubscriptionUsed(sub.id, timestamp);
        } else {
          failed++;
          if (outcome.kind === 'expired') {
            service.store.deleteSubscriptionById(sub.id);
          }
        }
      }

      return { sent, failed };
    },
  );

  done();
};
