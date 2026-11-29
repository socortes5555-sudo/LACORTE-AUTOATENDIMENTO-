// LaCorte Online: instalacao independente e fallback offline somente da interface publica.
// Nunca armazenar respostas da API, pedidos, sessoes ou dados pessoais.
const CACHE = 'lacorte-online-shell-v2';
const SHELL = new URL('./', self.registration.scope).href;
self.addEventListener('install', event => {
  event.waitUntil((async () => {
    try {
      const cache = await caches.open(CACHE);
      const response = await fetch(SHELL, { cache: 'reload', credentials: 'same-origin' });
      if (response.ok) await cache.put(SHELL, response);
    } catch (error) {
      console.warn('Interface offline indisponivel na instalacao', error);
    }
    await self.skipWaiting();
  })());
});
self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    for (const key of await caches.keys()) {
      if (key.startsWith('lacorte-online-shell-') && key !== CACHE) await caches.delete(key);
    }
    await self.clients.claim();
  })());
});
self.addEventListener('fetch', event => {
  const request = event.request;
  const url = new URL(request.url);
  if (request.method !== 'GET' || url.origin !== self.location.origin) return;
  if (request.mode === 'navigate' && url.pathname.startsWith(new URL(self.registration.scope).pathname)) {
    event.respondWith((async () => {
      try { return await fetch(request, { cache: 'no-store' }); }
      catch (error) {
        const fallback = await caches.match(SHELL);
        if (fallback) return fallback;
        throw error;
      }
    })());
    return;
  }
  if (request.destination === 'script' || request.destination === 'style' || url.pathname.endsWith('.webmanifest')) {
    event.respondWith(fetch(request, { cache: 'no-store' }));
  }
});
