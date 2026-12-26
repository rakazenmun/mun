self.addEventListener("install", () => self.skipWaiting());

const pages = () => self.clients.matchAll({ type: "window", includeUncontrolled: true });

// an open page plays its own sound
self.addEventListener("push", (ev) => {
  const { title, navigate, tag, silent } = ev.data.json().notification;
  ev.waitUntil(pages().then((all) => {
    const quiet = silent || all.some((p) => p.visibilityState === "visible");
    return self.registration.showNotification(title, { tag, silent: quiet, renotify: !quiet, icon: "icon-192.png", badge: "badge.png", data: navigate });
  }));
});

self.addEventListener("notificationclick", (ev) => {
  ev.notification.close();
  const { data } = ev.notification;
  ev.waitUntil(pages().then(async ([page]) => {
    if (!page) return self.clients.openWindow(data);
    await page.focus();
    page.postMessage({ open: data });
  }));
});
