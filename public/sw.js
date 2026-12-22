// Minimal service worker whose only job is push notifications — the morning reminder and the bell's
// notices (films, Disciple Sunday passage, Ordinary sermon/worship). This app has no offline/caching
// strategy, so there's nothing else here.
self.addEventListener("push", (event) => {
  let data = { title: "Wordflow", body: "Today's reading is ready.", url: "/", tag: "wordflow-daily-reminder" };
  try {
    if (event.data) data = { ...data, ...event.data.json() };
  } catch {
    // ignore malformed payloads, fall back to the default text above
  }

  const work = [
    self.registration.showNotification(data.title, {
      body: data.body,
      icon: "/icons/192",
      badge: "/icons/192",
      tag: data.tag,
      data: { url: data.url || "/" },
    }),
  ];
  // The number on the home-screen icon = unread notices in the bell.
  if (typeof data.badge === "number" && self.navigator && "setAppBadge" in self.navigator) {
    work.push((data.badge > 0 ? self.navigator.setAppBadge(data.badge) : self.navigator.clearAppBadge()).catch(() => {}));
  }
  event.waitUntil(Promise.all(work));
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const url = (event.notification.data && event.notification.data.url) || "/";
  event.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((clients) => {
      for (const client of clients) {
        if ("focus" in client) {
          if ("navigate" in client) client.navigate(url).catch(() => {});
          return client.focus();
        }
      }
      if (self.clients.openWindow) return self.clients.openWindow(url);
    }),
  );
});
