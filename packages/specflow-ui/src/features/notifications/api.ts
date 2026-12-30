import type {
  NotificationLocale,
  NotificationPreferences,
  NotificationSettingsResponse,
  RegisterPushSubscriptionRequest,
  RegisterPushSubscriptionResponse,
  SendTestNotificationResponse,
} from '@nevo/specflow-contracts/notifications';

async function readJsonOrThrow<T>(response: Response): Promise<T> {
  if (!response.ok) {
    let message = `Request failed (${String(response.status)})`;
    try {
      const body = (await response.json()) as { message?: string };
      if (typeof body.message === 'string' && body.message.length > 0) {
        message = body.message;
      }
    } catch {
      // Ignore parse failure on error body.
    }

    throw new Error(message);
  }

  return (await response.json()) as T;
}

export async function fetchNotificationSettings(): Promise<NotificationSettingsResponse> {
  const response = await fetch('/api/notifications/settings', {
    credentials: 'same-origin',
    headers: { Accept: 'application/json' },
  });

  return readJsonOrThrow<NotificationSettingsResponse>(response);
}

export async function updateNotificationPreferences(
  preferences: NotificationPreferences,
): Promise<NotificationSettingsResponse> {
  const response = await fetch('/api/notifications/settings', {
    method: 'PUT',
    credentials: 'same-origin',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json',
    },
    body: JSON.stringify({ preferences }),
  });

  return readJsonOrThrow<NotificationSettingsResponse>(response);
}

export async function registerPushSubscription(
  input: RegisterPushSubscriptionRequest,
): Promise<RegisterPushSubscriptionResponse> {
  const response = await fetch('/api/notifications/subscriptions', {
    method: 'PUT',
    credentials: 'same-origin',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json',
    },
    body: JSON.stringify(input),
  });

  return readJsonOrThrow<RegisterPushSubscriptionResponse>(response);
}

export async function deletePushSubscription(id: string): Promise<void> {
  const response = await fetch(`/api/notifications/subscriptions/${encodeURIComponent(id)}`, {
    method: 'DELETE',
    credentials: 'same-origin',
    headers: { Accept: 'application/json' },
  });

  await readJsonOrThrow<{ deleted: boolean }>(response);
}

export async function sendTestPushNotification(
  subscriptionId?: string,
  locale?: NotificationLocale,
): Promise<SendTestNotificationResponse> {
  const response = await fetch('/api/notifications/test', {
    method: 'POST',
    credentials: 'same-origin',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json',
    },
    body: JSON.stringify({
      ...(subscriptionId ? { subscriptionId } : {}),
      ...(locale ? { locale } : {}),
    }),
  });

  return readJsonOrThrow<SendTestNotificationResponse>(response);
}
