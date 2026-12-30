export type PushBrowserState =
  | { readonly kind: 'insecure-context' }
  | { readonly kind: 'unsupported' }
  | { readonly kind: 'denied' }
  | { readonly kind: 'ready'; readonly permission: NotificationPermission };

export function getPushBrowserState(): PushBrowserState {
  if (typeof window === 'undefined') {
    return { kind: 'unsupported' };
  }

  if (!window.isSecureContext) {
    return { kind: 'insecure-context' };
  }

  if (
    !('serviceWorker' in navigator) ||
    !('PushManager' in window) ||
    !('Notification' in window)
  ) {
    return { kind: 'unsupported' };
  }

  if (Notification.permission === 'denied') {
    return { kind: 'denied' };
  }

  return { kind: 'ready', permission: Notification.permission };
}

export function urlBase64ToUint8Array(base64Url: string): Uint8Array<ArrayBuffer> {
  const padding = '='.repeat((4 - (base64Url.length % 4)) % 4);
  const base64 = (base64Url + padding).replace(/-/gu, '+').replace(/_/gu, '/');
  const raw = atob(base64);
  const buffer = new ArrayBuffer(raw.length);
  const bytes = new Uint8Array(buffer);
  for (let i = 0; i < raw.length; i++) {
    bytes[i] = raw.charCodeAt(i);
  }

  return bytes;
}

export function describeCurrentDevice(
  userAgent = typeof navigator !== 'undefined' ? navigator.userAgent : '',
): string {
  const browser = userAgent.includes('Edg/')
    ? 'Edge'
    : userAgent.includes('Firefox/')
      ? 'Firefox'
      : userAgent.includes('Chrome/')
        ? 'Chrome'
        : userAgent.includes('Safari/')
          ? 'Safari'
          : 'Browser';

  const os = userAgent.includes('Android')
    ? 'Android'
    : /iPhone|iPad|iPod/u.test(userAgent)
      ? 'iOS'
      : userAgent.includes('Windows')
        ? 'Windows'
        : /Mac OS X|Macintosh/u.test(userAgent)
          ? 'macOS'
          : userAgent.includes('Linux')
            ? 'Linux'
            : 'Device';

  return `${browser} · ${os}`;
}

export async function getCurrentPushSubscription(): Promise<PushSubscription | null> {
  if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) {
    return null;
  }

  const registration = await navigator.serviceWorker.getRegistration('/');
  if (!registration) {
    return null;
  }

  return registration.pushManager.getSubscription();
}

export async function subscribeCurrentBrowser(vapidPublicKey: string): Promise<{
  readonly endpoint: string;
  readonly keys: { readonly p256dh: string; readonly auth: string };
}> {
  const permission = await Notification.requestPermission();
  if (permission !== 'granted') {
    throw new Error(
      permission === 'denied'
        ? 'Notification permission was denied.'
        : 'Notification permission was not granted.',
    );
  }

  const registration = await navigator.serviceWorker.register('/sw.js', { scope: '/' });
  await navigator.serviceWorker.ready;

  const existing = await registration.pushManager.getSubscription();
  const subscription =
    existing ??
    (await registration.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: urlBase64ToUint8Array(vapidPublicKey),
    }));

  const json = subscription.toJSON();
  const endpoint = json.endpoint ?? subscription.endpoint;
  const p256dh = json.keys?.p256dh;
  const auth = json.keys?.auth;
  if (!endpoint || !p256dh || !auth) {
    throw new Error('Browser returned an incomplete push subscription.');
  }

  return {
    endpoint,
    keys: { p256dh, auth },
  };
}

export async function unsubscribeCurrentBrowser(): Promise<void> {
  const subscription = await getCurrentPushSubscription();
  if (subscription) {
    await subscription.unsubscribe();
  }
}
