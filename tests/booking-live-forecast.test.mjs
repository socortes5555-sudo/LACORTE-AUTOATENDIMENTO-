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
test('push alerta atraso e telas preservam horário reservado e chegada',()=>{
 const push=read('supabase/functions/lacorte-booking-push/index.ts');assert.match(push,/lacorte_booking_push_claim_v2/);assert.match(push,/Atraso na fila/);assert.match(push,/Chegue às/);assert.match(push,/atendimentos à frente/);
 const online=read('online/index.html'),staff=read('app.js');assert.match(online,/Seu horário permanece fixo:/);assert.match(online,/O horário reservado não mudou/);assert.match(online,/Chegue às/);assert.match(read('online/service-worker.js'),/payload.tag/);assert.match(staff,/Horário fixo:/);assert.match(staff,/Só iniciar serviços que terminem antes da reserva/);
});

test('reservas de 15 minutos respeitam profissional selecionado e início de atendimento',()=>{
 const rule=read('supabase/migrations/20261205013227_lacorte_booking_barber_choice_15min.sql');assert.match(rule,/x.slot>=date_trunc\('minute',v_now\)\+interval '15 minutes'/);assert.match(rule,/v_start<date_trunc\('minute',v_now\)\+interval '15 minutes'/);assert.equal((rule.match(/v_requested_barber is null or b.id=v_requested_barber/g)||[]).length,2);assert.match(rule,/k.starts_at<now\(\)\+make_interval\(mins=>v_duration\)/);assert.match(rule,/lacorte-booking-start:/);assert.match(rule,/lacorte-bookings:/);
});
