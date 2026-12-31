// Keeps the viewer's own files on the device so the 23MB engine is downloaded
// once and documents open offline. Documents are never cached.
const CACHE = "hwp-viewer";
const PAGES = ["./", "guide.html", "privacy.html"];
const ASSETS = []; // filled in by scripts/build-site.sh

const absolute = path => new URL(path, self.registration.scope).href;
const assetUrls = new Set(ASSETS.map(absolute));

self.addEventListener("install", event => event.waitUntil((async () => {
  const cache = await caches.open(CACHE);
  // Asset addresses change with their content, so a cached one is never stale.
  for (const url of assetUrls) if (!(await cache.match(url))) await cache.add(url);
  await cache.addAll(PAGES.map(page => new Request(page, { cache: "reload" })));
  await self.skipWaiting();
})()));

self.addEventListener("activate", event => event.waitUntil((async () => {
  const cache = await caches.open(CACHE);
  const keep = new Set([...assetUrls, ...PAGES.map(absolute)]);
  for (const request of await cache.keys()) if (!keep.has(request.url)) await cache.delete(request);
  await self.clients.claim();
})()));

self.addEventListener("fetch", event => {
  const { request } = event;
  if (request.method !== "GET") return;
  if (assetUrls.has(request.url)) {
    event.respondWith(caches.match(request.url).then(hit => hit ?? fetch(request)));
  } else if (request.mode === "navigate") {
    const { origin, pathname } = new URL(request.url);
    // "no-cache" asks the server first, so a new version shows on the next visit.
    event.respondWith(fetch(request.url, { cache: "no-cache" }).catch(async () =>
      (await caches.match(origin + pathname)) ?? (await caches.match(absolute("./"))) ?? Response.error()));
  }
});
