// LaCorte Online: instalacao independente e fallback offline somente da interface publica.
// Nunca armazenar respostas da API, pedidos, sessoes ou dados pessoais.
const CACHE = 'lacorte-online-shell-v16';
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
      if (/^lacorte[-_]/i.test(key) && key !== CACHE) await caches.delete(key);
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
    event.respondWith(fetch(request, { cache: /^[a-f0-9]{16}$/i.test(url.searchParams.get('v')||'') ? 'default' : 'no-store' }));
  }
});
// Push da fila não carrega código de chegada na tela bloqueada.
self.addEventListener('push', event => {
  let payload={};try{payload=event.data?.json()||{};}catch{}
  event.waitUntil(self.registration.showNotification(payload.title||'La Corte',{
    body:payload.body||'Confira sua reserva na fila pelo aplicativo.',
    icon:new URL('../assets/lacorte-mascote-192.png',self.registration.scope).href,
    tag:typeof payload.tag==='string'&&payload.tag.startsWith('lacorte-booking-')?payload.tag:'lacorte-booking-reminder',data:{url:SHELL}
  }));
});
self.addEventListener('notificationclick', event => {
  event.notification.close();
  event.waitUntil((async()=>{const tabs=await clients.matchAll({type:'window',includeUncontrolled:true});const existing=tabs.find(tab=>tab.url.startsWith(SHELL));if(existing)return existing.focus();return clients.openWindow(SHELL);})());
});
