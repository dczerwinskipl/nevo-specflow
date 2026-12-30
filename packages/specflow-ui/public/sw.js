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
      icon: '/icon-192.png',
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
        const visibleClient = windowClients.find(
          (client) => client.focused || client.visibilityState === 'visible',
        );
        if (visibleClient && 'focus' in visibleClient) {
          try {
            if ('navigate' in visibleClient && visibleClient.url !== targetUrl) {
              await visibleClient.navigate(targetUrl);
            }

            return await visibleClient.focus();
          } catch {
            // Fall through to openWindow if navigating/focusing the visible client fails.
          }
        }

        if (self.clients.openWindow) {
          try {
            return await self.clients.openWindow(targetUrl);
          } catch {
            // Fall through to focusing an existing background client.
          }
        }

        for (const client of windowClients) {
          if ('focus' in client) {
            try {
              if ('navigate' in client && client.url !== targetUrl) {
                await client.navigate(targetUrl);
              }

              return await client.focus();
            } catch {
              // Try next client.
            }
          }
        }

        return undefined;
      }),
  );
});
