/* Hearth service worker: receives Web Push alerts for gma-phone and mirrors them to the watch. */
self.addEventListener("install", () => {
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(self.clients.claim());
});

self.addEventListener("push", (event) => {
  let data = {};
  try {
    data = event.data ? event.data.json() : {};
  } catch (_err) {
    data = { title: "Hearth", body: event.data ? event.data.text() : "" };
  }
  const title = data.title || "🔥 Hearth";
  const options = {
    body: data.body || "Family is checking.",
    icon: data.icon || "/icon-192.png",
    badge: data.badge || "/icon-192.png",
    tag: data.tag || "hearth-case",
    renotify: true,
    requireInteraction: true,
    vibrate: [200, 100, 200, 100, 200],
    data: data.data || {},
  };
  event.waitUntil(self.registration.showNotification(title, options));
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  event.waitUntil(
    (async () => {
      const all = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
      const client = all.find((c) => c.url.includes("/gma")) || all[0];
      if (client) return client.focus();
      return self.clients.openWindow("/gma");
    })(),
  );
});
