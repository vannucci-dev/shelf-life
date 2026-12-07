// Web Push handlers (task 14), imported into the generated service worker by
// vite.config.ts (workbox.importScripts). Plain JavaScript: it is copied as is.
//
// Messages are JSON: { title, body, url, tag? } (supabase/functions/_shared/webPush.ts).
// iOS revokes the subscription of a site that receives a push without showing
// a notification, so every push shows one, even if its data is unreadable.

self.addEventListener('push', (event) => {
  let data = {};
  try {
    data = event.data ? event.data.json() : {};
  } catch {
    data = { body: event.data ? event.data.text() : '' };
  }
  const title = typeof data.title === 'string' && data.title ? data.title : 'Shelf Life';
  const options = {
    body: typeof data.body === 'string' ? data.body : '',
    icon: '/pwa-192x192.png',
    badge: '/pwa-64x64.png',
    tag: typeof data.tag === 'string' ? data.tag : undefined,
    data: {
      url: typeof data.url === 'string' && data.url.startsWith('/') ? data.url : '/use-soon',
    },
  };
  event.waitUntil(self.registration.showNotification(title, options));
});

// Tapping a notification opens its page (Req 5.3): reuse an open window when
// there is one, otherwise start the app there.
self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const path = (event.notification.data && event.notification.data.url) || '/use-soon';
  const target = new URL(path, self.location.origin).href;
  event.waitUntil(
    (async () => {
      const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
      const open = windows.find((w) => new URL(w.url).origin === self.location.origin);
      if (open) {
        await open.focus();
        if (open.url !== target && 'navigate' in open) await open.navigate(target);
        return;
      }
      await self.clients.openWindow(target);
    })(),
  );
});
