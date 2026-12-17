// Ruut Ledger service worker.
// - /assets/* (hashed, immutable): cache-first.
// - navigations: network-first, fall back to the cached app shell when offline.
// - GET /api/*: network-first, fall back to the last good response, marked
//   with `x-sw-cache: 1` so the UI can say it is showing cached data.
// Redirects (an expired Cloudflare Access session) are never cached.
const VERSION = "v1";
const SHELL = `shell-${VERSION}`;
const ASSETS = `assets-${VERSION}`;
const API = `api-${VERSION}`;

self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(SHELL).then((c) => c.addAll(["/", "/manifest.webmanifest", "/icon-192.png"])).catch(() => {}));
  self.skipWaiting();
});

self.addEventListener("activate", (e) => {
  e.waitUntil(
    caches.keys().then((keys) => Promise.all(keys.filter((k) => ![SHELL, ASSETS, API].includes(k)).map((k) => caches.delete(k)))).then(() => self.clients.claim()),
  );
});

const cacheable = (res) => res && res.ok && res.type === "basic" && !res.redirected;

async function networkFirst(req, cacheName, mark) {
  const cache = await caches.open(cacheName);
  try {
    const res = await fetch(req);
    if (cacheable(res)) cache.put(req, res.clone());
    return res;
  } catch (err) {
    const hit = await cache.match(req, { ignoreSearch: false });
    if (!hit) throw err;
    if (!mark) return hit;
    const headers = new Headers(hit.headers);
    headers.set("x-sw-cache", "1");
    return new Response(await hit.blob(), { status: hit.status, headers });
  }
}

self.addEventListener("fetch", (e) => {
  const req = e.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;

  if (url.pathname.startsWith("/assets/")) {
    e.respondWith(
      caches.open(ASSETS).then(async (c) => {
        const hit = await c.match(req);
        if (hit) return hit;
        const res = await fetch(req);
        if (cacheable(res)) c.put(req, res.clone());
        return res;
      }),
    );
  } else if (req.mode === "navigate") {
    e.respondWith(
      fetch(req).catch(async () => (await caches.open(SHELL)).match("/")),
    );
  } else if (url.pathname.startsWith("/api/")) {
    e.respondWith(networkFirst(req, API, true));
  }
});

// Web Push: payloads are {title, body, tag, url} from src/worker/push.ts.
self.addEventListener("push", (e) => {
  let data = {};
  try {
    data = e.data ? e.data.json() : {};
  } catch {
    data = { title: "Ruut Ledger", body: e.data ? e.data.text() : "" };
  }
  e.waitUntil(
    self.registration.showNotification(data.title || "Ruut Ledger", {
      body: data.body || "",
      icon: "/icon-192.png",
      badge: "/icon-192.png",
      tag: data.tag,
      data: { url: data.url || "/#/auctions/watch" },
    }),
  );
});

self.addEventListener("notificationclick", (e) => {
  e.notification.close();
  const target = (e.notification.data && e.notification.data.url) || "/";
  e.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((list) => {
      for (const c of list) {
        if ("focus" in c) {
          c.navigate(target);
          return c.focus();
        }
      }
      return self.clients.openWindow(target);
    }),
  );
});

// The browser rotated the subscription: re-subscribe with the same server key and tell the site.
self.addEventListener("pushsubscriptionchange", (e) => {
  const key = e.oldSubscription && e.oldSubscription.options.applicationServerKey;
  if (!key) return;
  e.waitUntil(
    self.registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key }).then((sub) =>
      fetch("/api/push/subscription", {
        method: "PUT",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(sub.toJSON()),
      }),
    ),
  );
});
