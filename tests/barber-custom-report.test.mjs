import assert from 'node:assert/strict';
import test from 'node:test';
import {readFileSync} from 'node:fs';
const source=readFileSync(new URL('../barber.js',import.meta.url),'utf8');
test('barber chooses a date interval independently of admin filters',()=>{
 const start=source.indexOf('function barberReportRange(');
 const end=source.indexOf('let barberHistoryPeriod',start);
 assert.ok(start>=0&&end>start);
 const range=new Function('localQueueDate','reportDateRange','let barberCustomReportRange={start:"2026-12-01",end:"2026-12-01"};'+source.slice(start,end)+'; return barberReportRange("custom");')(()=> '2026-12-03',()=>{throw Error('Admin range must not be used')});
 assert.deepEqual(range,{start:'2026-12-01',end:'2026-12-01',label:'Período personalizado'});
 assert.match(source,/data-barber-custom-range/);
 assert.match(source,/const range = barberReportRange\(period\)/);
 assert.match(source,/eq\("barber_id",state.barberId\)/);
});
