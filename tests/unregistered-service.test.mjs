import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';

const app=readFileSync(new URL('../app.js',import.meta.url),'utf8');
const sql=readFileSync(new URL('../supabase/migrations/20261202124609_lacorte_staff_unregistered_service.sql',import.meta.url),'utf8');
test('atendimento simplificado exige nome e sobrenome, dispensa telefone e CPF e encaminha ao pagamento',()=>{
  assert.match(app,/name="anonymous"/);
  assert.match(app,/field.required=isNew/);
  assert.match(app,/name="simple_first_name"/);
  assert.match(app,/name="simple_last_name"/);
  assert.match(app,/field.required=enabled/);
  assert.match(app,/noCustomer&&\(!firstName\|\|!lastName\)/);
  assert.match(app,/noCustomer\?await db\.rpc\('lacorte_staff_add_simple_walkin',\{p_first_name:firstName,p_last_name:lastName/);
  assert.match(app,/renderBarberPayment\(response.data.queue_id\)/);
  assert.match(app,/openPaymentMethodDialog\(response.data.queue_id,content,refresh\)/);
});
test('migração legada preserva histórico financeiro sem criar cliente',()=>{
  assert.match(sql,/alter column customer_id drop not null/);
  assert.match(sql,/values\(v_id,null,v_day,v_number,'waiting'/);
  assert.match(sql,/perform private\.lacorte_start_service_internal\(v_id\)/);
  assert.doesNotMatch(sql,/insert into public\.customers/i);
  assert.match(sql,/revoke all on function public\.lacorte_staff_add_unregistered\(text\[\],uuid\) from public,anon/);
});
