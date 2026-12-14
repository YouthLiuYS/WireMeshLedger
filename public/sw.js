const key = 'wiremesh-ledger-shell-v10';
const assets = ['/', '/styles.css', '/app.js', '/domain.js', '/storage.js', '/icons.js',
  '/manifest.webmanifest', '/assets/icon-192.png', '/assets/icon-512.png', '/assets/mesh.webp'];

self.addEventListener('install', event => {
  event.waitUntil(caches.open(key).then(cache => cache.addAll(assets)));
});

self.addEventListener('activate', event => {
  event.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(name => name.startsWith('wiremesh-ledger-shell-') && name !== key).map(name => caches.delete(name)))));
});

self.addEventListener('fetch', event => {
  const url = new URL(event.request.url);
  if (event.request.method !== 'GET' || url.origin !== self.location.origin || !assets.includes(url.pathname) || url.search) return;
  event.respondWith(fetch(event.request).catch(async () => (await caches.open(key)).match(event.request)));
});
