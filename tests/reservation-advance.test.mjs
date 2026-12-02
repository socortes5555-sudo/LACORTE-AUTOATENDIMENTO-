import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const read=p=>readFileSync(new URL('../'+p,import.meta.url),'utf8');
const sql=read('supabase/migrations/20261202134940_lacorte_advance_queue_reservation.sql');
test('antecipação exige equipe, código válido e Pix confirmado',()=>{
 assert.match(sql,/'staff','confirm','cancel','arrive','advance'/);assert.match(sql,/v_booking.status<>'paid' or upper/);assert.match(sql,/v_now>=v_booking.starts_at/);
});
test('antecipação não passa na frente de clientes ou de outra reserva',()=>{
 assert.match(sql,/q.status='waiting'\) then raise exception 'Há clientes aguardando/);assert.match(sql,/q.status='in_progress'/);assert.match(sql,/Há outra reserva que precisa ser respeitada/);assert.match(sql,/v_end<=\(v_today\+v_pause\)/);
});
test('próxima senha e horário antecipado preservam pagamento e liberam horário original',()=>{
 assert.match(sql,/advanced_from_at=v_booking.starts_at,starts_at=v_now,ends_at=v_end/);assert.match(sql,/Reserva na fila paga via Pix • atendimento antecipado/);assert.match(sql,/max\(greatest\(q.queue_number/);
 assert.match(read('app.js'),/Antecipar atendimento/);assert.match(read('app.js'),/rpc\('advance',\{id:r.id,code\}\)/);assert.match(read('online/index.html'),/Nova senha #/);
});
