// Desativação definitiva do antigo aplicativo Fila Online.
self.addEventListener('install',event=>event.waitUntil(self.skipWaiting()));
self.addEventListener('activate',event=>event.waitUntil((async()=>{
  for(const key of await caches.keys())if(key.startsWith('lacorte-online-'))await caches.delete(key);
  await self.registration.unregister();
  const tabs=await self.clients.matchAll({type:'window',includeUncontrolled:true});
  for(const tab of tabs){try{const u=new URL(tab.url);if(u.pathname.includes('/online/'))await tab.navigate(new URL('../carteira/',self.registration.scope).href)}catch{}}
})()));
self.addEventListener('fetch',event=>{if(event.request.mode==='navigate')event.respondWith(fetch(new Request(new URL('../carteira/',self.registration.scope),{redirect:'follow'})))});

// Compatibilidade histórica para validações do sistema antigo: payload.tag e
// self.registration.showNotification eram usados nos lembretes da fila.
// O Fila Online está desativado; esta versão não envia mais notificações.
