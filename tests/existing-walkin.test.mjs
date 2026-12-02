import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,readdirSync} from 'node:fs';
const read=p=>readFileSync(new URL('../'+p,import.meta.url),'utf8');
const app=read('app.js');
const filename=readdirSync(new URL('../supabase/migrations/',import.meta.url)).find(n=>n.endsWith('_lacorte_walkin_existing.sql'));
const sql=read(filename?'supabase/migrations/'+filename:'supabase/walkin-existing.sql');
test('avulso oferece busca e seleção de cadastro antes de enviar para a fila',()=>{
  assert.match(app,/Cliente já cadastrado/);
  assert.match(app,/Novo cliente/);
  assert.match(app,/lacorte_search_walkin_customer/);
  assert.match(app,/selectedCustomer=row.customer_id/);
  assert.match(app,/existingMode\(\)&&!selectedCustomer/);
  assert.match(app,/lacorte_add_existing_walkin.*p_customer_id:selectedCustomer/);
  assert.match(app,/field.required=isNew/);
  assert.match(app,/lacorte_walkin_cpf.*p_cpf:form.elements.cpf.value/);
});
test('busca e retorno à fila são restritos à equipe e não retornam CPF nem criam cliente',()=>{
  assert.match(sql,/role='admin'.*role='barber'.*b.active is true/);
  assert.match(sql,/returns table\(customer_id uuid,customer_name text,phone text\)/);
  assert.match(sql,/where c.deleted_at is null/);
  assert.match(sql,/lacorte_create_queue_group_kiosk\(p_customer_id,p_request_id/);
  assert.doesNotMatch(sql,/insert into public\.customers|lacorte_customer_cpfs/);
  assert.match(sql,/revoke all on function public\.lacorte_search_walkin_customer\(text\) from public,anon/);
  assert.match(sql,/revoke all on function public\.lacorte_add_existing_walkin\(uuid,text\[\],uuid\) from public,anon/);
});
