/* D38: service worker của Sổ Tiền — chỉ để nhận báo về điện thoại (không cache trang). */
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (event) => event.waitUntil(self.clients.claim()));

self.addEventListener("push", (event) => {
  event.waitUntil(
    (async () => {
      let msg = null;
      try {
        msg = event.data ? event.data.json() : null;
      } catch {
        msg = null;
      }
      if (!msg || typeof msg.title !== "string") {
        msg = { title: "Sổ Tiền", body: "Có thông báo mới.", url: "/thong-bao" };
      }
      await self.registration.showNotification(msg.title, {
        body: msg.body || "",
        icon: "/icon-192.png",
        badge: "/icon-192.png",
        tag: msg.tag || "so-tien",
        data: { url: typeof msg.url === "string" && msg.url.startsWith("/") ? msg.url : "/" },
      });
    })(),
  );
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const url = (event.notification.data && event.notification.data.url) || "/";
  event.waitUntil(
    (async () => {
      const wins = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
      for (const w of wins) {
        if ("focus" in w) {
          try {
            await w.navigate(url);
          } catch {
            /* trang khác origin hoặc chưa điều khiển: mở cửa sổ mới */
          }
          return w.focus();
        }
      }
      return self.clients.openWindow(url);
    })(),
  );
});
