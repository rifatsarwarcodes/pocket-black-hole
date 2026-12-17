// Keeps a copy of everything the page needs, so it opens without a connection.
// It only ever answers requests for this page's own files and sends nothing of its own.
const CACHE = "pocket-1";
const ASSETS = new URL("assets/", self.registration.scope).pathname;

self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (event) => event.waitUntil(self.clients.claim()));

self.addEventListener("fetch", (event) => {
  const { request } = event;
  const url = new URL(request.url);
  if (request.method !== "GET" || url.origin !== location.origin || url.search) return;
  const fixed = url.pathname.startsWith(ASSETS);
  event.respondWith(
    caches.open(CACHE).then(async (cache) => {
      const kept = await cache.match(request);
      // Files under assets/ carry a fingerprint in their name and never change.
      if (kept && fixed) return kept;
      const fresh = fetch(request).then((response) => {
        if (response.ok) cache.put(request, response.clone());
        return response;
      });
      if (!kept) return fresh;
      if (request.mode === "navigate") return fresh.catch(() => kept);
      fresh.catch(() => {});
      return kept;
    }),
  );
});
