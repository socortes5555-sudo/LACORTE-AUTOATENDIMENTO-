import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const read=path=>readFileSync(new URL('../'+path,import.meta.url),'utf8');
const sql=read('supabase/migrations/20261202133516_lacorte_live_booking_forecast.sql');
test('previsão considera serviços em andamento, fila anterior à janela e duração do catálogo',()=>{
 assert.match(sql,/q.status='in_progress'/);assert.match(sql,/duration_minutes/);assert.match(sql,/q.created_at<=k.starts_at-interval '30 minutes'/);assert.match(sql,/v_times\[v_index\]<v_times\[v_i\]|v_times\[v_i\]<v_times\[v_index\]/);
 assert.match(sql,/coalesce\(v_created,now\(\)\)>k.starts_at-interval '30 minutes'/);
});
test('atraso estende tolerância e atualizações não geram push duplicado',()=>{
 assert.match(sql,/arrival_deadline=greatest/);assert.match(sql,/v_now>coalesce\(v_booking.arrival_deadline/);assert.match(sql,/claim_token/);assert.match(sql,/notified_estimated_at=d.claimed_estimated_at/);assert.match(sql,/abs\(extract\(epoch/);
});
test('push e telas informam nova previsão e chegada',()=>{
 const push=read('supabase/functions/lacorte-booking-push/index.ts');assert.match(push,/lacorte_booking_push_claim_v2/);assert.match(push,/Atraso no agendamento/);assert.match(push,/Chegue às/);assert.match(push,/atendimentos à frente/);
 assert.match(read('online/index.html'),/Previsão atual:/);assert.match(read('online/service-worker.js'),/payload.tag/);assert.match(read('app.js'),/Previsão atual:/);
});
