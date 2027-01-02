const CACHE_NAME = 'bigbowl-v13';
const PRECACHE_URLS = [
  '/',
  '/site.webmanifest',
  '/sw-register.js',
  '/favicon-32.png?v=2',
  '/favicon-48.png?v=2',
  '/favicon-192.png?v=2',
  '/icon-192.png?v=2',
  '/icon-512.png?v=2',
  '/apple-touch-icon-v2.png?v=2',
];

const NETWORK_FIRST_PATHS = new Set([
  '/sw-register.js',
  '/site.webmanifest',
  '/favicon.ico',
  '/favicon-32.png',
  '/favicon-48.png',
  '/favicon-192.png',
  '/favicon-512.png',
  '/icon-192.png',
  '/icon-512.png',
  '/apple-touch-icon.png',
  '/apple-touch-icon-v2.png',
]);

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(PRECACHE_URLS)).catch(() => {})
  );
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k)))
    )
  );
  self.clients.claim();
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  const pathLower = url.pathname.toLowerCase();
  if (
    pathLower.startsWith('/ws/') ||
    pathLower.startsWith('/api/') ||
    pathLower.startsWith('/cdn-cgi/') ||
    pathLower.startsWith('/.well-known/') ||
    pathLower === '/robots.txt' ||
    pathLower === '/sitemap.xml'
  ) {
    return;
  }

  if (request.mode === 'navigate') {
    event.respondWith(
      fetch(request)
        .then((res) => {
          if (res.ok && res.type === 'basic' && !res.redirected && pathLower === '/' && !url.search) {
            const clone = res.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put('/', clone)).catch(() => {});
          }
          return res;
        })
        .catch(async () => (await caches.match('/')) || new Response('Offline', { status: 503 }))
    );
    return;
  }

  if (NETWORK_FIRST_PATHS.has(pathLower)) {
    event.respondWith(
      fetch(request)
        .then((res) => {
          if (res.ok && res.type === 'basic') {
            const clone = res.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(request, clone)).catch(() => {});
          }
          return res;
        })
        .catch(() => caches.match(request))
    );
    return;
  }

  event.respondWith(
    caches.match(request).then(
      (cached) =>
        cached ||
        fetch(request)
          .then((res) => {
            if (res.ok && res.type === 'basic') {
              const clone = res.clone();
              caches.open(CACHE_NAME).then((cache) => cache.put(request, clone)).catch(() => {});
            }
            return res;
          })
          .catch(() => cached)
    )
  );
});
