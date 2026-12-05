// Sempre buscar a publicação atual; não armazenar clientes nem dados operacionais.
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (event) => event.waitUntil((async()=>{
  // Remove somente caches legados da LaCorte; não mexe em sessão nem dados locais.
  for(const key of await caches.keys())if(/^lacorte[-_]/i.test(key)&&!key.startsWith('lacorte-online-shell-'))await caches.delete(key);
  await self.clients.claim();
})()));
self.addEventListener('fetch', (event) => {
  const request=event.request;
  if(request.method!=='GET' || new URL(request.url).origin!==self.location.origin)return;
  if(request.mode==='navigate' || ['script','style'].includes(request.destination)){
    const versioned = request.mode !== 'navigate' && /^[a-f0-9]{16}$/i.test(new URL(request.url).searchParams.get('v')||'');
    event.respondWith(fetch(new Request(request,{cache:versioned?'default':'no-store'})));
  }
});
