// KAIDA service worker — browser push only: actuality reminders (docs/slices/actuality-reminders) and the operator's
// card removal (docs/slices/seller-removal-notify). No caching, no offline mode.
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()));

self.addEventListener('push', (event) => {
  let data = {};
  try {
    data = event.data ? event.data.json() : {};
  } catch {
    data = {};
  }
  const title = typeof data.title === 'string' ? data.title : 'KAIDA';
  event.waitUntil(self.registration.showNotification(title, {
    body: typeof data.body === 'string' ? data.body : '',
    tag: typeof data.tag === 'string' && data.tag !== '' ? data.tag : 'kaida-actuality',
    data: { url: typeof data.url === 'string' && data.url.startsWith('/') ? data.url : '/seller' },
  }));
});

// Opens the notification's seller link («Актуальность», a removed card) in an open KAIDA tab, otherwise in a new one.
self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const url = new URL(event.notification.data?.url ?? '/seller', self.location.origin).href;
  event.waitUntil((async () => {
    const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    for (const client of windows) {
      if (new URL(client.url).origin === self.location.origin && 'navigate' in client) {
        await client.focus();
        return client.navigate(url);
      }
    }
    return self.clients.openWindow(url);
  })());
});
