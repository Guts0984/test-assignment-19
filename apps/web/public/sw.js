/* Keeps the application shell available offline. API traffic is never cached. */
const CACHE = 'messenger-shell-v1';
const SHELL = '/';
const BYPASS = ['/api/', '/socket.io/', '/docs', '/push-stub/'];

self.addEventListener('install', () => self.skipWaiting());

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((names) => Promise.all(names.filter((n) => n !== CACHE).map((n) => caches.delete(n))))
      .then(() => self.clients.claim()),
  );
});

const store = async (key, response) => {
  if (response.ok) await (await caches.open(CACHE)).put(key, response.clone());
  return response;
};

/* Pages: the network first; offline, the cached shell opens any path. */
const page = async (request) => {
  try {
    return await store(SHELL, await fetch(request));
  } catch (error) {
    const cached = await caches.match(SHELL);
    if (cached) return cached;
    throw error;
  }
};

/* Build assets have hashed names, so a cached copy is always right. */
const asset = async (request) =>
  (await caches.match(request)) ?? store(request, await fetch(request));

self.addEventListener('fetch', (event) => {
  const { request } = event;
  const url = new URL(request.url);
  if (request.method !== 'GET' || url.origin !== self.location.origin) return;
  if (BYPASS.some((prefix) => url.pathname.startsWith(prefix))) return;
  if (request.mode === 'navigate') event.respondWith(page(request));
  else if (url.pathname.startsWith('/_next/static/') || url.pathname === '/icon.svg') {
    event.respondWith(asset(request));
  }
});

/* The first visit happens before this worker controls the page: it sends what it used. */
self.addEventListener('message', (event) => {
  if (event.data?.type !== 'precache') return;
  const urls = event.data.urls.filter(
    (u) => new URL(u, self.location.origin).origin === self.location.origin,
  );
  event.waitUntil(
    Promise.all(
      urls.map(async (u) => {
        const path = new URL(u, self.location.origin).pathname;
        const key = path.startsWith('/_next/static/') || path === '/icon.svg' ? u : null;
        if (!key && path !== SHELL) return;
        await store(key ?? SHELL, await fetch(u));
      }),
    ).then(() => event.source?.postMessage({ type: 'precached' })),
  );
});
