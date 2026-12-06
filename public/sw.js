/* Service worker for the Hostel Mess & Meal Tracker.
 *
 * Strategy: precache the app shell so it opens offline, then serve
 * fingerprinted assets from cache and fall back to the network only when a
 * file is genuinely missing. Navigations always resolve to index.html so a
 * deep link or an installed-app launch never 404s.
 *
 * Bump CACHE_VERSION on release: it names the cache and triggers cleanup.
 */
const CACHE_VERSION = "v6";
const CACHE_NAME = `mess-tracker-${CACHE_VERSION}`;

// Everything needed for a cold, offline start. Fonts and hashed bundles are
// added at install time by scanning the built index.html.
const SHELL = ["/", "/index.html", "/manifest.webmanifest", "/icon.svg"];

self.addEventListener("install", (event) => {
  event.waitUntil(
    (async () => {
      const cache = await caches.open(CACHE_NAME);
      await cache.addAll(SHELL);
      // Cache the current build's hashed assets so the first offline load works.
      try {
        const response = await fetch("/", { cache: "reload" });
        const html = await response.clone().text();
        const shell = new Response(html, {
          status: 200,
          headers: { "Content-Type": "text/html; charset=utf-8" },
        });
        await cache.put("/", shell.clone());
        await cache.put("/index.html", shell);
        const urls = new Set();
        for (const match of html.matchAll(/(?:src|href)="(\/assets\/[^"]+)"/g)) urls.add(match[1]);
        urls.add("/icons/icon-192.png");
        urls.add("/icons/icon-512.png");
        urls.add("/icons/apple-touch-icon.png");
        await Promise.all(
          [...urls].map(async (url) => {
            try {
              const res = await fetch(url, { cache: "reload" });
              if (res.ok) await cache.put(url, res);
            } catch {
              /* a missing asset must not fail the whole install */
            }
          }),
        );
      } catch {
        /* offline during install: the shell is still cached */
      }
      await self.skipWaiting();
    })(),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      const names = await caches.keys();
      await Promise.all(names.filter((name) => name.startsWith("mess-tracker-") && name !== CACHE_NAME).map((name) => caches.delete(name)));
      await self.clients.claim();
    })(),
  );
});

/** Hashed files never change, so they can be served without revalidation. */
const isImmutable = (url) => url.pathname.startsWith("/assets/") || url.pathname.startsWith("/icons/");

/* Cloudflare serves /index.html as a 307 to /. A cached response that is the
 * product of a redirect has `redirected === true`, and Chromium refuses to
 * satisfy a navigation with one — the page fails with net::ERR_FAILED and the
 * user sees Chrome's offline error even though the shell is cached. Rebuilding
 * the response clears that flag. */
async function plainShell(response) {
  if (!response || !response.redirected) return response;
  const body = await response.blob();
  return new Response(body, {
    status: 200,
    statusText: "OK",
    headers: { "Content-Type": "text/html; charset=utf-8" },
  });
}

/** Looks a page up by path, ignoring query strings and trailing slashes. */
async function matchPage(cache, pathname) {
  const candidates = [pathname, pathname.replace(/\/$/, "") || "/", "/", "/index.html"];
  for (const key of candidates) {
    const hit = await cache.match(key, { ignoreSearch: true });
    if (hit) return plainShell(hit);
  }
  return null;
}

self.addEventListener("fetch", (event) => {
  const { request } = event;
  if (request.method !== "GET") return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  // Never cache the worker itself or API-shaped requests.
  if (url.pathname === "/sw.js" || url.pathname.startsWith("/api/")) return;

  // Navigations: network first so a new deploy is picked up, cache as fallback.
  // Every path resolves to the cached shell — the app routes internally, so a
  // deep link or an installed-app launch must never hit the network dead end.
  if (request.mode === "navigate") {
    event.respondWith(
      (async () => {
        const cache = await caches.open(CACHE_NAME);
        try {
          const response = await fetch(request);
          if (response.ok && response.type === "basic") {
            const copy = new Response(await response.clone().text(), {
              status: 200,
              headers: { "Content-Type": "text/html; charset=utf-8" },
            });
            cache.put("/", copy.clone());
            cache.put("/index.html", copy);
          }
          return response;
        } catch {
          const shell = await matchPage(cache, url.pathname);
          return shell || new Response("Offline", { status: 503, statusText: "Offline" });
        }
      })(),
    );
    return;
  }

  event.respondWith(
    (async () => {
      const cache = await caches.open(CACHE_NAME);
      const cached = await cache.match(request, { ignoreSearch: true });
      if (cached) {
        // Refresh immutable entries only if they somehow went stale.
        if (!isImmutable(url)) {
          fetch(request)
            .then((response) => {
              if (response.ok) cache.put(request, response.clone());
            })
            .catch(() => {});
        }
        return cached;
      }
      try {
        const response = await fetch(request);
        if (response.ok) cache.put(request, response.clone());
        return response;
      } catch {
        return new Response("Offline", { status: 503, statusText: "Offline" });
      }
    })(),
  );
});

/* ---------------- push notifications ---------------- */

/* A push arrives from the server even when the app is closed, so this handler
 * is what draws the notification on a locked phone. `showNotification` must be
 * called for every push, otherwise Chrome shows a generic "site updated"
 * notice instead. */
self.addEventListener("push", (event) => {
  let payload = {};
  try {
    payload = event.data ? event.data.json() : {};
  } catch {
    payload = { title: "Mess Tracker", body: event.data ? event.data.text() : "Time to log today’s meals." };
  }
  const title = typeof payload.title === "string" && payload.title ? payload.title : "Mess Tracker";
  const options = {
    body: typeof payload.body === "string" ? payload.body : "Time to log today’s meals.",
    icon: "/icons/icon-192.png",
    badge: "/icons/favicon-32.png",
    tag: typeof payload.tag === "string" ? payload.tag : "mess-reminder",
    // One reminder per slot: a newer push replaces the older, unnotified one.
    renotify: true,
    requireInteraction: false,
    data: { url: typeof payload.url === "string" ? payload.url : "/" },
  };
  event.waitUntil(self.registration.showNotification(title, options));
});

/* Tapping the notification focuses the open app, or opens the right page. */
self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const target = new URL(event.notification.data?.url || "/", self.location.origin).href;
  event.waitUntil(
    (async () => {
      const windows = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
      for (const client of windows) {
        if (client.url.startsWith(self.location.origin)) {
          await client.focus();
          client.postMessage({ type: "notification-click", url: target });
          return;
        }
      }
      await self.clients.openWindow(target);
    })(),
  );
});

// Lets the page ask a waiting worker to take over immediately.
self.addEventListener("message", (event) => {
  if (event.data === "SKIP_WAITING") self.skipWaiting();
  // Lets the page confirm which build is actually running on this phone.
  if (event.data && event.data.type === "version" && event.ports[0]) {
    event.ports[0].postMessage({ version: CACHE_VERSION });
  }
});
