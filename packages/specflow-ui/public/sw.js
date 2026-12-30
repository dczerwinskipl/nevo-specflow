self.addEventListener('install', () => {
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(self.clients.claim());
});

function sameOriginTargetUrl(rawUrl) {
  if (typeof rawUrl !== 'string' || !rawUrl.startsWith('/')) {
    return new URL('/', self.location.origin).href;
  }

  try {
    const resolved = new URL(rawUrl, self.location.origin);
    if (resolved.origin !== self.location.origin) {
      return new URL('/', self.location.origin).href;
    }

    return resolved.href;
  } catch {
    return new URL('/', self.location.origin).href;
  }
}

self.addEventListener('push', (event) => {
  if (!event.data) {
    return;
  }

  let payload;
  try {
    payload = event.data.json();
  } catch {
    return;
  }

  if (
    !payload ||
    typeof payload !== 'object' ||
    payload.v !== 1 ||
    typeof payload.title !== 'string' ||
    typeof payload.body !== 'string'
  ) {
    return;
  }

  const targetUrl = sameOriginTargetUrl(payload.url);
  const tag =
    typeof payload.tag === 'string' && payload.tag.length > 0 ? payload.tag : 'nevo-specflow';

  event.waitUntil(
    self.registration.showNotification(payload.title, {
      body: payload.body,
      icon: '/icon-192.png?v=3',
      badge: '/badge-96.png',
      tag,
      data: { url: targetUrl },
    }),
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const rawUrl = event.notification.data?.url;
  const targetUrl =
    typeof rawUrl === 'string'
      ? (() => {
          try {
            const parsed = new URL(rawUrl, self.location.origin);

            return parsed.origin === self.location.origin
              ? parsed.href
              : new URL('/', self.location.origin).href;
          } catch {
            return new URL('/', self.location.origin).href;
          }
        })()
      : new URL('/', self.location.origin).href;

  event.waitUntil(
    self.clients
      .matchAll({ type: 'window', includeUncontrolled: true })
      .then(async (windowClients) => {
        const sortedClients = [...windowClients].sort((a, b) => {
          const aScore = (a.focused ? 2 : 0) + (a.visibilityState === 'visible' ? 1 : 0);
          const bScore = (b.focused ? 2 : 0) + (b.visibilityState === 'visible' ? 1 : 0);

          return bScore - aScore;
        });

        for (const client of sortedClients) {
          if ('focus' in client) {
            try {
              const focused = await client.focus();
              const targetClient = focused ?? client;
              if ('navigate' in targetClient && targetClient.url !== targetUrl) {
                await targetClient.navigate(targetUrl);
              }

              return targetClient;
            } catch {
              // Try next client or fall back to openWindow.
            }
          }
        }

        if (self.clients.openWindow) {
          return self.clients.openWindow(targetUrl);
        }

        return undefined;
      }),
  );
});
