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

self.addEventListener('push',event=>{
 let data={};
 try{data=event.data?.json()||{}}catch{data={}}
 const title='LaCorte • Novo pedido online';
 event.waitUntil(self.registration.showNotification(title,{
  body:'Um cliente enviou um pedido. Abra o painel para conferir o pagamento.',
  icon:'assets/lacorte-mascote-192.png',
  badge:'assets/lacorte-mascote-192.png',
  tag:'lacorte-online-'+String(data.order_id||Date.now()),
  renotify:true,
  requireInteraction:true,
  data:{url:new URL('barbeiros.html',self.registration.scope).href}
 }));
});
self.addEventListener('notificationclick',event=>{
 event.notification.close();
 const url=event.notification.data?.url||new URL('barbeiros.html',self.registration.scope).href;
 event.waitUntil(self.clients.matchAll({type:'window',includeUncontrolled:true}).then(async clients=>{
  const existing=clients.find(c=>c.url.startsWith(url));
  if(existing)return existing.focus();
  return self.clients.openWindow(url);
 }));
});
