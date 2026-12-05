/* Service worker for the Hostel Mess & Meal Tracker.
 *
 * Strategy: precache the app shell so it opens offline, then serve
 * fingerprinted assets from cache and fall back to the network only when a
 * file is genuinely missing. Navigations always resolve to index.html so a
 * deep link or an installed-app launch never 404s.
 *
 * Bump CACHE_VERSION on release: it names the cache and triggers cleanup.
 */
const CACHE_VERSION = "v3";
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
        const response = await fetch("/index.html", { cache: "reload" });
        const html = await response.clone().text();
        await cache.put("/index.html", response);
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

/** Looks a page up by path, ignoring query strings and trailing slashes. */
async function matchPage(cache, pathname) {
  return (
    (await cache.match(pathname, { ignoreSearch: true })) ||
    (await cache.match(pathname.replace(/\/$/, "") || "/")) ||
    (await cache.match("/index.html")) ||
    (await cache.match("/"))
  );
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
          if (response.ok) cache.put("/index.html", response.clone());
          return response;
        } catch (error) {
          console.log("[sw] navigation offline:", url.pathname, String(error));
          let shell = null;
          try {
            shell = await matchPage(cache, url.pathname);
          } catch (matchError) {
            console.log("[sw] cache match threw:", String(matchError));
          }
          console.log("[sw] shell found:", Boolean(shell), shell ? shell.status : "none");
          return shell || new Response("Offline and not cached", { status: 503, headers: { "Content-Type": "text/plain" } });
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

// Lets the page ask a waiting worker to take over immediately.
self.addEventListener("message", (event) => {
  if (event.data === "SKIP_WAITING") self.skipWaiting();
});
