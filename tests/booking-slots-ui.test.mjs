import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
const html=readFileSync(new URL('../online/index.html',import.meta.url),'utf8');
const loader=html.slice(html.indexOf('async function loadBookingSlots(){'),html.indexOf('function initBookingUi(){'));
function fixture(){
 const elements={};
 function node(){return {value:'',children:[],dataset:{},style:{},textContent:'',disabled:false,replaceChildren(...children){this.children=children;this.value='';},add(el){this.children.push(el);},append(el){this.children.push(el);},querySelectorAll(){return this.children},setAttribute(k,v){this[k]=v},click(){this.onclick?.()}}}
 for(const id of ['bookingLoadSlots','bookingSlots','bookingTimeGrid','bookingStatus','bookingDay'])elements[id]=node();
 const selectedServices=new Set(),calls=[];
 const context={bookingUiReady:true,bookingMode:true,bookingSlotVersion:0,selectedServices,familyMembers:[],catalog:[{id:'cut',price:45,duration_minutes:45},{id:'short',price:15,duration_minutes:15}],el:id=>elements[id],document:{createElement:node},Option:function(label,value){this.label=label;this.value=value},bookingRpc:async(action,payload)=>{calls.push({action,payload});return [payload.day+'T12:00:00Z',payload.day+'T17:00:00Z'];}};
 vm.createContext(context);vm.runInContext(loader,context);
 return {context,elements,selectedServices,calls};
}
test('lista de horários abre em todos os dias úteis antes de escolher serviço',async()=>{
 const {context,elements,calls}=fixture();
 for(let d=7;d<=12;d++){elements.bookingDay.value='2026-12-'+String(d).padStart(2,'0');await context.loadBookingSlots();assert.equal(elements.bookingTimeGrid.children.length,2);assert.equal(elements.bookingTimeGrid.children[0].textContent,'09:00');assert.equal(elements.bookingTimeGrid.children[1].textContent,'14:00');assert.equal(elements.bookingLoadSlots.disabled,false);}
 assert.equal(calls.length,6);assert.equal(calls[0].payload.service_ids[0],'short');
});
test('seleciona horário pelo botão e revalida quando serviço é escolhido',async()=>{
 const {context,elements,selectedServices,calls}=fixture();elements.bookingDay.value='2026-12-05';await context.loadBookingSlots();elements.bookingTimeGrid.children[1].click();assert.equal(elements.bookingSlots.value,'2026-12-05T17:00:00Z');selectedServices.add('cut');await context.loadBookingSlots();assert.equal(calls[1].payload.service_ids[0],'cut');assert.equal(elements.bookingSlots.value,'2026-12-05T17:00:00Z');
});
test('consultar automaticamente quando o dia muda ou os serviços mudam',()=>{
 assert.match(html,/day\.onchange=.*scheduleBookingSlotsRefresh/);assert.match(html,/if\(bookingUiReady&&bookingMode\)scheduleBookingSlotsRefresh/);assert.match(html,/bookingTimeGrid/);
});
