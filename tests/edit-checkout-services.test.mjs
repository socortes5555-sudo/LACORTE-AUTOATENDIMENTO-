import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
const read=p=>readFileSync(new URL('../'+p,import.meta.url),'utf8');
const app=read('app.js'),sql=read('supabase/migrations/20261202135937_lacorte_edit_services_at_checkout.sql');
test('editor adiciona e altera o serviço com preços originais e novos',()=>{
 function node(){return {children:[],value:'',replaceChildren(...children){this.children=children;this.value='';},append(...children){this.children.push(...children);},add(el){this.children.push(el);}};}
 const nodes=Object.fromEntries(['lines','select','add','error'].map(k=>[k,node()]));const container={querySelector:s=>nodes[s.match(/data-service-(\w+)/)[1]]};
 const context={document:{createElement:node},Option:function(label,value){this.label=label;this.value=value},money:n=>'R$ '+n};vm.createContext(context);vm.runInContext(app.slice(app.indexOf('function mountCheckoutServiceEditor'),app.indexOf('async function openPaymentMethodDialog')),context);
 let edits=0;const editor=context.mountCheckoutServiceEditor(container,{items:[{id:'combo',name:'Corte + barba',price:80}],catalog:[{id:'combo',name:'Combo',price:85},{id:'sobrancelha',name:'Sobrancelha',price:15},{id:'corte',name:'Corte',price:45}]},()=>edits++);
 nodes.select.value='sobrancelha';nodes.add.onclick();assert.equal(editor.subtotal(),95);nodes.lines.children[0].children[1].onclick();assert.equal(editor.subtotal(),15);nodes.select.value='corte';nodes.add.onclick();assert.equal(editor.subtotal(),60);assert.equal(edits,3);
});
test('fechamento edita itens e usa cálculo financeiro e estoque existente',()=>{
 assert.match(sql,/for update/);assert.match(sql,/private\.is_lacorte_barber\(q.barber_id\)/);assert.match(sql,/delete from public\.lacorte_queue_items/);assert.match(sql,/perform private\.lacorte_finish_service_details_with_products_internal/);assert.match(sql,/previous_items,final_items/);
});
test('apenas diferença de atendimento pré-pago é cobrada e estorno exige confirmação',()=>{
 assert.match(sql,/v_pix<least\(v_prepaid,v_net\)/);assert.match(sql,/v_refund>0 and p_refund_confirmed/);assert.match(app,/Restante a cobrar/);assert.match(read('barber.js'),/p_service_ids:editor.ids\(\)/);
});
