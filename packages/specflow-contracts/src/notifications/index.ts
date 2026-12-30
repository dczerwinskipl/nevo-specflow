import { Type, type Static } from 'typebox';

export const NOTIFICATION_CATEGORIES = [
  'agent-attention',
  'automation-attention',
  'manual-step-finished',
  'automation-completed',
] as const;
export type NotificationCategory = (typeof NOTIFICATION_CATEGORIES)[number];

export const NOTIFICATION_LOCALES = ['en', 'pl'] as const;
export type NotificationLocale = (typeof NOTIFICATION_LOCALES)[number];
export const NotificationLocaleSchema = Type.Union([Type.Literal('en'), Type.Literal('pl')]);

export const NotificationPreferencesSchema = Type.Object(
  {
    agentAttention: Type.Boolean(),
    automationAttention: Type.Boolean(),
    manualStepFinished: Type.Boolean(),
    automationCompleted: Type.Boolean(),
    locale: Type.Optional(NotificationLocaleSchema),
  },
  { additionalProperties: false },
);
export type NotificationPreferences = Static<typeof NotificationPreferencesSchema>;

export const DEFAULT_NOTIFICATION_PREFERENCES: NotificationPreferences = {
  agentAttention: true,
  automationAttention: true,
  manualStepFinished: true,
  automationCompleted: true,
};

export const PushSubscriptionDeviceSchema = Type.Object(
  {
    id: Type.String({ minLength: 1 }),
    label: Type.String({ minLength: 1, maxLength: 120 }),
    createdAt: Type.String({ minLength: 1 }),
    lastUsedAt: Type.Optional(Type.String({ minLength: 1 })),
  },
  { additionalProperties: false },
);
export type PushSubscriptionDevice = Static<typeof PushSubscriptionDeviceSchema>;

export const NotificationSettingsResponseSchema = Type.Object(
  {
    available: Type.Boolean(),
    vapidPublicKey: Type.Optional(Type.String({ minLength: 1 })),
    preferences: NotificationPreferencesSchema,
    subscriptions: Type.Array(PushSubscriptionDeviceSchema),
  },
  { additionalProperties: false },
);
export type NotificationSettingsResponse = Static<typeof NotificationSettingsResponseSchema>;

export const UpdateNotificationSettingsRequestSchema = Type.Object(
  {
    preferences: NotificationPreferencesSchema,
  },
  { additionalProperties: false },
);
export type UpdateNotificationSettingsRequest = Static<
  typeof UpdateNotificationSettingsRequestSchema
>;

export const RegisterPushSubscriptionRequestSchema = Type.Object(
  {
    endpoint: Type.String({ minLength: 1, maxLength: 2048 }),
    keys: Type.Object(
      {
        p256dh: Type.String({ minLength: 1, maxLength: 512 }),
        auth: Type.String({ minLength: 1, maxLength: 256 }),
      },
      { additionalProperties: false },
    ),
    label: Type.Optional(Type.String({ minLength: 1, maxLength: 120 })),
  },
  { additionalProperties: false },
);
export type RegisterPushSubscriptionRequest = Static<typeof RegisterPushSubscriptionRequestSchema>;

export const RegisterPushSubscriptionResponseSchema = PushSubscriptionDeviceSchema;
export type RegisterPushSubscriptionResponse = Static<
  typeof RegisterPushSubscriptionResponseSchema
>;

export const SendTestNotificationRequestSchema = Type.Object(
  {
    subscriptionId: Type.Optional(Type.String({ minLength: 1 })),
    locale: Type.Optional(NotificationLocaleSchema),
  },
  { additionalProperties: false },
);
export type SendTestNotificationRequest = Static<typeof SendTestNotificationRequestSchema>;

export const SendTestNotificationResponseSchema = Type.Object(
  {
    sent: Type.Integer({ minimum: 0 }),
    failed: Type.Integer({ minimum: 0 }),
  },
  { additionalProperties: false },
);
export type SendTestNotificationResponse = Static<typeof SendTestNotificationResponseSchema>;

/** Versioned payload delivered to the Service Worker via Web Push. */
export const WebPushPayloadSchema = Type.Object(
  {
    v: Type.Literal(1),
    category: Type.Union([
      Type.Literal('agent-attention'),
      Type.Literal('automation-attention'),
      Type.Literal('manual-step-finished'),
      Type.Literal('automation-completed'),
      Type.Literal('test'),
    ]),
    title: Type.String({ minLength: 1, maxLength: 160 }),
    body: Type.String({ minLength: 1, maxLength: 320 }),
    tag: Type.String({ minLength: 1, maxLength: 120 }),
    url: Type.String({ minLength: 1, maxLength: 512 }),
  },
  { additionalProperties: false },
);
export type WebPushPayload = Static<typeof WebPushPayloadSchema>;
