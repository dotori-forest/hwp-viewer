// Keeps the viewer's own files on the device so it opens offline. The 23MB engine
// is kept only after a document needed it. Documents are never cached.
const CACHE = "hwp-viewer";
const PAGES = ["./", "guide.html", "privacy.html"];
const ASSETS = []; // filled in by scripts/build-site.sh
const ENGINE = []; // filled in by scripts/build-site.sh

const absolute = path => new URL(path, self.registration.scope).href;
const assetUrls = new Set(ASSETS.map(absolute));
const engineUrls = new Set(ENGINE.map(absolute));

// Asset addresses change with their content, so a cached one is never stale.
async function keep(urls) {
  const cache = await caches.open(CACHE);
  for (const url of urls) if (!(await cache.match(url))) await cache.add(url);
}

self.addEventListener("install", event => event.waitUntil((async () => {
  const cache = await caches.open(CACHE);
  await keep(assetUrls);
  await cache.addAll(PAGES.map(page => new Request(page, { cache: "reload" })));
  await self.skipWaiting();
})()));

self.addEventListener("activate", event => event.waitUntil((async () => {
  const cache = await caches.open(CACHE);
  const wanted = new Set([...assetUrls, ...engineUrls, ...PAGES.map(absolute)]);
  for (const request of await cache.keys()) if (!wanted.has(request.url)) await cache.delete(request);
  await self.clients.claim();
})()));

self.addEventListener("message", event => {
  if (event.data === "keep-engine") event.waitUntil(keep(engineUrls));
  if (event.data === "keep-fonts") event.waitUntil(keep([...engineUrls].filter(url => url.includes(".woff2"))));
});

self.addEventListener("fetch", event => {
  const { request } = event;
  if (request.method !== "GET") return;
  const address = request.url.split("#")[0]; // what follows # only asks for another instance of a script
  if (assetUrls.has(address) || engineUrls.has(address)) {
    event.respondWith(caches.match(address).then(hit => hit ?? fetch(request)));
  } else if (request.mode === "navigate") {
    const { origin, pathname } = new URL(request.url);
    // "no-cache" asks the server first, so a new version shows on the next visit.
    event.respondWith(fetch(request.url, { cache: "no-cache" }).catch(async () =>
      (await caches.match(origin + pathname)) ?? (await caches.match(absolute("./"))) ?? Response.error()));
  }
});
