import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
const read=path=>readFileSync(new URL('../'+path,import.meta.url),'utf8');
const app=read('app.js'), online=read('online/index.html');
const get=(s,a,b)=>s.slice(s.indexOf(a),s.indexOf(b,s.indexOf(a)));
function staffFixture(role,id='user-a'){
 const map=new Map(),calls=[];
 const ctx={state:{role,user:{id}},sessionStorage:{getItem:k=>map.get(k),setItem:(k,v)=>map.set(k,v)},adminView:'queue',professionalView:'queue',
 renderQueueDashboard:()=>calls.push('dashboard'),renderAdminQueue:()=>calls.push('fila'),renderAdminOnlineOrders:()=>calls.push('online-orders'),renderBarberHistory:()=>calls.push('history'),renderBarberReports:()=>calls.push('reports'),renderBarberProfile:()=>calls.push('profile')};
 vm.createContext(ctx);vm.runInContext(get(app,'const staffViews=','function showStaffStartup'),ctx);return {ctx,calls,map};
}
test('administrador continua na fila ou pedidos após recarregar',()=>{
 const {ctx,calls}=staffFixture('admin');ctx.rememberStaffView('fila');ctx.restoreStaffView();assert.equal(calls.at(-1),'fila');ctx.rememberStaffView('online-orders');ctx.restoreStaffView();assert.equal(calls.at(-1),'online-orders');
});
test('barbeiro restaura relatórios, histórico e perfil sem misturar contas',()=>{
 const {ctx,calls}=staffFixture('barber');for(const tab of ['reports','history','profile']){ctx.rememberStaffView(tab);ctx.restoreStaffView();assert.equal(calls.at(-1),tab)}ctx.state.user.id='user-b';ctx.restoreStaffView();assert.equal(calls.at(-1),'dashboard');assert.equal(ctx.professionalView,'queue');
});
test('login profissional não é mostrado antes da verificação e a navegação salva a aba',()=>{
 for(const path of ['barbeiros.html','equipe/index.html']){const page=read(path);assert.match(page,/Carregando painel/);assert.doesNotMatch(page,/<form id="staff-login-form"/)}
 assert.match(app,/showStaffStartup\(\);\s*if\(!await handleStaffAuthCallback/);assert.match(app,/restoreStaffView\(\);/);assert.match(read('admin.js'),/rememberStaffView\(adminView\)/);assert.match(read('barber.js'),/rememberStaffView\(view==='payment'\?'queue':view\)/);
});
test('online preserva somente abas seguras por conta',()=>{
 const storage=new Map(),ctx={historyOwner:'a',sessionStorage:{getItem:k=>storage.get(k)}};vm.createContext(ctx);vm.runInContext(get(online,'const onlineRestorableTabs=','function showTab('),ctx);storage.set('lacorte-online-tab:a','queue');assert.equal(ctx.savedOnlineTab(),'queue');storage.set('lacorte-online-tab:a','pix');assert.equal(ctx.savedOnlineTab(),'home');ctx.historyOwner='b';assert.equal(ctx.savedOnlineTab(),'home');
});
test('cache antigo da LaCorte é limpo sem tocar armazenamento de sessão',async()=>{
 const deleted=[],handlers={};const ctx={self:{addEventListener:(e,fn)=>handlers[e]=fn,clients:{claim:async()=>{}},registration:{scope:'https://example.com/'}},caches:{keys:async()=>['lacorte-old-1','lacorte-online-shell-v15','unrelated'],delete:async k=>deleted.push(k)},URL,Request,fetch};
 vm.createContext(ctx);vm.runInContext(read('service-worker.js'),ctx);let pending;handlers.activate({waitUntil:p=>pending=p});await pending;assert.deepEqual(deleted,['lacorte-old-1']);
});
