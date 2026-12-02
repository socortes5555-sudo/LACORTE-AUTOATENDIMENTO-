import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const read=path=>readFileSync(new URL('../'+path,import.meta.url),'utf8');
const booking=read('supabase/migrations/20261202130456_lacorte_paid_bookings.sql');
const push=read('supabase/migrations/20261202130747_lacorte_booking_push_reminders.sql');
const online=read('online/index.html'),staff=read('app.js');
test('agendamento verifica disponibilidade por duração, dia e profissional',()=>{
 assert.match(booking,/duration_minutes/);assert.match(booking,/extract\(isodow from v_day\)=7/);assert.match(booking,/lacorte-bookings:/);
 assert.match(booking,/k\.starts_at<v_end and k\.ends_at>v_start/);
});
test('código é exclusivo, só existe após confirmação de Pix e é exigido para iniciar',()=>{
 assert.match(booking,/code text unique/);assert.match(booking,/set status='paid',code=v_code/);
 assert.match(booking,/v_booking\.status<>'paid' or upper/);assert.match(booking,/v_booking\.barber_id,v_today,v_number,'in_progress'/);
 assert.match(booking,/case when p_action='mine' and k.status in \('paid','arrived'\) then k.code end/);
});
test('cliente escolhe dia e horário antes de pagar e vê o código; equipe valida na agenda',()=>{
 assert.match(online,/Reservar horário na fila/);assert.match(online,/bookingRpc\('request'/);assert.match(online,/Código: '\+r.code/);
 assert.match(staff,/Validar código e iniciar atendimento/);assert.match(staff,/rpc\('arrive',\{id:r.id,code\}\)/);
});
test('lembrete usa servidor, janela de trinta minutos e controle de duplicação',()=>{
 assert.match(push,/cron.schedule\('lacorte-booking-reminders','\* \* \* \* \*'/);
 assert.match(push,/k.starts_at between now\(\) and now\(\)\+interval '30 minutes'/);
 assert.match(push,/primary key\(booking_id,subscription_id\)/);assert.match(push,/grant execute on function public.lacorte_booking_push_claim\(\) to service_role/);
 assert.match(read('online/service-worker.js'),/showNotification/);
});
