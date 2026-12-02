import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync, readdirSync} from 'node:fs';
const read=p=>readFileSync(new URL('../'+p,import.meta.url),'utf8');
const app=read('app.js'), online=read('online/index.html'), admin=read('admin.js'), barber=read('barber.js'), kiosk=read('supabase/functions/lacorte-kiosk/index.ts');
const filename=readdirSync(new URL('../supabase/migrations/',import.meta.url)).find(n=>n.endsWith('_lacorte_cpf_registration.sql'));
const sql=read(filename?'supabase/migrations/'+filename:'supabase/cpf-registration.sql');
test('CPF obrigatório nas três modalidades de cadastro',()=>{
  assert.match(app,/id="cpf"[^>]*required/);
  assert.match(app,/cpf:document\.querySelector\("#cpf"\)\.value/);
  assert.match(app,/name="cpf"[^>]*required/);
  assert.match(app,/lacorte_walkin_cpf.*p_cpf:form\.elements\.cpf\.value/);
  assert.match(online,/id="completeCpf"[^>]*required/);
  assert.match(online,/lacorte_online_register_cpf.*p_cpf:el\("completeCpf"\)\.value/);
  assert.match(kiosk,/lacorte_kiosk_register_cpf/);
  assert.match(sql,/private\.lacorte_normalize_cpf\(p_cpf\)/);
});
test('consulta administrativa isolada da fila, do cliente e do barbeiro',()=>{
  assert.match(sql,/alter table public\.lacorte_customer_cpfs enable row level security/);
  assert.match(sql,/alter table public\.lacorte_completed_service_cpfs enable row level security/);
  assert.match(sql,/revoke all on public\.lacorte_customer_cpfs, public\.lacorte_completed_service_cpfs from public, anon, authenticated/);
  assert.match(sql,/using \(\(select private\.lacorte_cpf_is_admin\(\)\)\)/);
  assert.match(sql,/where user_id=auth\.uid\(\) and role='admin'/);
  assert.match(sql,/if not private\.lacorte_cpf_is_admin\(\) then raise exception/);
  assert.doesNotMatch(sql,/alter table public\.(customers|lacorte_queue|lacorte_whatsapp_orders) add/);
  assert.doesNotMatch(barber,/lacorte_customer_cpfs|lacorte_completed_service_cpfs|lacorte_admin_order_cpfs/);
  assert.doesNotMatch(online,/lacorte_customer_cpfs|lacorte_completed_service_cpfs|lacorte_admin_order_cpfs/);
  assert.doesNotMatch(kiosk,/customer:.*cpf:/);
});
test('CPF persiste no histórico concluído e aparece na comanda administrativa',()=>{
  assert.match(sql,/if new\.status='completed'/);
  assert.match(sql,/after insert or update of status on public\.lacorte_queue/);
  assert.match(admin,/row\.status==="completed".*cpfByQueue\[row\.id\]/);
  assert.match(admin,/lacorte_admin_order_cpfs/);
  assert.match(admin,/cpfByOrder\[order\.order_id\]/);
});
