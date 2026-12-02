import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const read=path=>readFileSync(new URL('../'+path,import.meta.url),'utf8');
test('reserva na fila substitui os rótulos anteriores nas telas e no push',()=>{
 assert.match(read('online/index.html'),/Reservar horário na fila/);
 assert.match(read('online/index.html'),/RESERVA NA FILA /);
 assert.match(read('admin.js'),/Reservas da fila/);
 assert.match(read('app.js'),/Reservas da fila/);
 assert.match(read('barber.js'),/'bookings','Reservas'/);
 assert.match(read('supabase/functions/lacorte-booking-push/index.ts'),/Atraso na fila/);
 assert.doesNotMatch(read('supabase/functions/lacorte-booking-push/index.ts'),/agendament/i);
});
test('registros históricos continuam reconhecidos como já pagos',()=>{
 assert.match(read('app.js'),/replace\(\/Agendamento pago via Pix\/g,'Reserva na fila paga via Pix'\)/);
 assert.match(read('barber.js'),/checkout\.prepaid_amount/);
 assert.match(read('supabase/migrations/20261202135937_lacorte_edit_services_at_checkout.sql'),/private\.lacorte_bookings b where b.queue_id=q.id and b.status='arrived'/);
});
