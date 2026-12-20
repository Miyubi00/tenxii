/* Service Worker AnonTalk: khusus Web Push saat browser/tab ditutup.
 * Sengaja tidak meng-cache halaman/JS agar pembaruan & config.js selalu segar. */

self.addEventListener("install", () => {
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(self.clients.claim());
});

self.addEventListener("push", (event) => {
  let payload = {};
  if (event.data) {
    try {
      payload = event.data.json();
    } catch {
      payload = { body: event.data.text() };
    }
  }

  const convId = typeof payload.convId === "string" ? payload.convId : "";
  const title = typeof payload.title === "string" && payload.title ? payload.title : "AnonTalk";
  const body = typeof payload.body === "string" && payload.body ? payload.body : "Ada pesan baru masuk.";
  const targetHash = convId ? `#/chat/${convId}` : "#/pesan";

  event.waitUntil(
    (async () => {
      // Kalau pengguna sudah fokus tepat di percakapan ini, jangan munculkan notif OS ganda.
      const clientsList = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
      for (const client of clientsList) {
        if (client.visibilityState === "visible" && client.focused) {
          try {
            const url = new URL(client.url);
            if (convId && url.hash.toLowerCase() === targetHash.toLowerCase()) return;
          } catch {
            /* abaikan */
          }
        }
      }

      const iconUrl = new URL("./icon-192.png", self.registration.scope).href;
      const badgeUrl = new URL("./badge-96.png", self.registration.scope).href;
      const tag = convId ? `anontalk-conv-${convId}` : "anontalk-msg";

      await self.registration.showNotification(title, {
        body,
        icon: iconUrl,
        badge: badgeUrl,
        tag,
        renotify: true,
        data: { convId, hash: targetHash },
      });
    })(),
  );
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const data = event.notification.data || {};
  const convId = typeof data.convId === "string" ? data.convId : "";
  const hash = typeof data.hash === "string" && data.hash ? data.hash : "#/pesan";
  const targetUrl = new URL(hash, self.registration.scope).href;

  event.waitUntil(
    (async () => {
      const clientsList = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
      const sameScope = clientsList.find((c) => {
        try {
          return c.url.startsWith(self.registration.scope);
        } catch {
          return false;
        }
      });

      if (sameScope) {
        await sameScope.focus();
        sameScope.postMessage({ type: "open-chat", convId, hash });
        return;
      }

      if (self.clients.openWindow) {
        await self.clients.openWindow(targetUrl);
      }
    })(),
  );
});
