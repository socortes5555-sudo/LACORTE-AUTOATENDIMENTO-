import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const read=path=>readFileSync(new URL('../'+path,import.meta.url),'utf8');
test('horários têm intervalo de almoço centralizado e impedem agendamentos que cruzem o intervalo',()=>{
 const sql=read('supabase/migrations/20261202131540_lacorte_split_opening_hours.sql');
 assert.match(sql,/lunch_start time not null default '12:00'/);assert.match(sql,/lunch_end time not null default '14:00'/);
 assert.match(sql,/opening_time<lunch_start and lunch_start<lunch_end and lunch_end<closing_time/);
 assert.match(sql,/x\.slot>\=\(v_day\+v_resume\)/);assert.match(sql,/v_end<=\(v_day\+v_pause\)/);
});
test('horário correto está no totem, online e configurações',()=>{
 for(const p of ['index.html','cliente/index.html'])assert.match(read(p),/09h às 12h • 14h às 20h/);
 assert.match(read('online/index.html'),/09:00 às 12:00 • 14:00 às 20:00/);
 assert.match(read('admin.js'),/lunch_start:f\.lunch_start\.value/);assert.match(read('app.js'),/time\(shop\.lunch_start\)/);
});
