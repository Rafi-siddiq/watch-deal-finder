// Shows phone alerts (lib/push.ts) and opens the listing when one is tapped. It doesn't cache or touch the site.
self.addEventListener("push", (event) => {
  const n = event.data ? event.data.json() : {};
  event.waitUntil(
    self.registration.showNotification(n.title || "Watch alert", { body: n.message || "", icon: "/favicon.ico", data: { url: n.url || "/" }, requireInteraction: true })
  );
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  event.waitUntil(self.clients.openWindow(event.notification.data.url));
});
