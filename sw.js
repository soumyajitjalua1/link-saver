importScripts("sync.js", "store.js");

const CACHE = "phd-saver-v2";
const SHELL = ["./", "index.html", "style.css", "app.js", "store.js", "sync.js", "manifest.webmanifest", "icons/icon-192.png", "icons/icon-512.png"];

self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener("activate", (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

// Network first (so updates arrive), cached copy when offline.
// ignoreSearch lets shared links (index.html?text=...) open offline too.
self.addEventListener("fetch", (e) => {
  if (e.request.method !== "GET" || new URL(e.request.url).origin !== location.origin) return;
  e.respondWith(
    fetch(e.request)
      .then((res) => {
        const copy = res.clone();
        caches.open(CACHE).then((c) => c.put(e.request, copy));
        return res;
      })
      .catch(() => caches.match(e.request, { ignoreSearch: true }))
  );
});

// Android Chrome wakes the installed app now and then; remind if it's past reminder time.
self.addEventListener("periodicsync", (e) => {
  // Sync first, so links saved on the laptop are included in the reminder.
  if (e.tag === "phd-reminder") e.waitUntil(Store.syncNow().then(() => Store.maybeRemind(self.registration)));
});

self.addEventListener("notificationclick", (e) => {
  e.notification.close();
  e.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((wins) => {
      for (const w of wins) if ("focus" in w) return w.focus();
      return self.clients.openWindow("./");
    })
  );
});
