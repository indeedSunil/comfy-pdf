// Vite fills in the exact static asset list and revision after the PDF.js assets are copied.
const prefix = 'comfypdf-shell:' + self.registration.scope + ':';
const cacheName = prefix + '__REVISION__';
const urls = new Set(__STATIC_FILES__.map(path => new URL(path, self.registration.scope).href));
const entry = new URL('index.html', self.registration.scope).href;

self.addEventListener('install', event => {
  // Leave the previous worker in control of open editors until those windows close.
  event.waitUntil((async () => {
    const cache = await caches.open(cacheName);
    await cache.addAll([...urls].map(url => new Request(url, { cache: 'reload' })));
  })());
});

self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    const previous = (await caches.keys()).filter(key => key.startsWith(prefix) && key !== cacheName);
    await Promise.all(previous.map(key => caches.delete(key)));
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', event => {
  const request = event.request;
  if (request.method !== 'GET' || request.headers.has('Range')) return;
  const url = new URL(request.url);
  let key = url.href;
  if (request.mode === 'navigate') {
    url.search = '';
    if (url.href === self.registration.scope || url.href === entry) key = entry;
  }
  // Never cache arbitrary requests, user files, or URL parameters.
  if (!urls.has(key)) return;
  event.respondWith(caches.match(key, { cacheName }).then(hit => hit || fetch(request)));
});
