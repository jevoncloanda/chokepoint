const home = new URL(self.registration.scope);
const index = new URL('./index.html', home);
const cacheName = `chokepoint-shell-v1:${home.href}`;
const assets = new URL('./assets/', home);
const pwaAssets = ['./manifest.webmanifest', './icon.svg', './icon-192.png', './icon-512.png', './apple-touch-icon.png']
  .map((path) => new URL(path, home).href);
const hashedAsset = /^[\w-]+-[\w-]{8,}\.(?:js|css)$/;

function isBuildAsset(url) {
  return url.origin === home.origin && !url.search && url.pathname.startsWith(assets.pathname)
    && hashedAsset.test(url.pathname.slice(assets.pathname.length));
}

async function saveShell(response) {
  if (!response.ok || response.redirected || !response.headers.get('content-type')?.includes('text/html')) return;
  const html = await response.clone().text();
  const urls = [...new Set(Array.from(html.matchAll(/(?:src|href)="(\.\/assets\/[^"\s]+)"/g),
    ([, path]) => new URL(path, home)).filter(isBuildAsset).map((url) => url.href))];
  if (!urls.some((url) => url.endsWith('.js'))) return;

  const cache = await caches.open(cacheName);
  // Cache the exact build entry points before publishing its offline shell.
  const missing = (await Promise.all(urls.map(async (url) =>
    (await cache.match(url, { ignoreVary: true })) ? null : url))).filter(Boolean);
  if (missing.length) await cache.addAll(missing);
  await cache.put(home.href, response);
}

self.addEventListener('install', (event) => {
  event.waitUntil(Promise.allSettled([
    fetch(home.href, { cache: 'no-store' }).then(saveShell),
    caches.open(cacheName).then((cache) => cache.addAll(pwaAssets)),
  ]));
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);

  if (request.mode === 'navigate' && url.origin === home.origin
    && (url.pathname === home.pathname || url.pathname === index.pathname)) {
    const response = fetch(request, { cache: 'no-store' });
    // Do not persist query-bearing navigations or personalized URLs.
    if (!url.search) event.waitUntil(response.then((res) => saveShell(res.clone())).catch(() => {}));
    event.respondWith(response.catch(async () => {
      const cache = await caches.open(cacheName);
      return (await cache.match(home.href)) ?? Response.error();
    }));
  } else if (['script', 'style'].includes(request.destination) && isBuildAsset(url)) {
    event.respondWith(caches.open(cacheName).then((cache) => cache.match(request, { ignoreVary: true })).catch(() => undefined)
      .then((cached) => cached ?? fetch(request)));
  } else if (pwaAssets.includes(url.href)) {
    // Fetch PWA metadata fresh online, but do not raise offline resource errors on the shell.
    event.respondWith(fetch(request).catch(async () => {
      const cache = await caches.open(cacheName);
      return (await cache.match(request)) ?? Response.error();
    }));
  }
  // API calls, multiplayer traffic, and other runtime requests are never intercepted.
});
