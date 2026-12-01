import test from "node:test";import assert from "node:assert/strict";import {readFileSync} from "node:fs";import {requestWhatsAppOrder,requestWhatsAppOrderForCustomer,whatsappMessage,whatsappShareUrl,listPendingWhatsAppOrders,approveWhatsAppOrder,myWhatsAppOrders} from "../integrations/whatsapp-manual-queue.mjs";
const db={rpc:async(name,args)=>({data:name==="lacorte_whatsapp_request"?[{order_id:"abc",service_name:"Degradê",amount:45}]:name==="lacorte_whatsapp_approve"?[{ticket_number:7,queue_id:"queue"}]:[],error:null})};
test("cria pedido e usa serviço escolhido",async()=>assert.equal((await requestWhatsAppOrder(db,"corte")).order_id,"abc"));
test("mensagem inclui chave Pix e instrução curta",()=>{const s=whatsappMessage({order_id:"abc",service_name:"Degradê",amount:45});assert.match(s,/Faça o Pix e envie o comprovante aqui\./);assert.doesNotMatch(s,/Aguardando confirmação/);assert.match(s,/PEDIDO #ABC/);assert.match(s,/\*Chave Pix:\*\n64215471000108\n/);assert.match(whatsappShareUrl({order_id:"abc",service_name:"Degradê",amount:45}),/^https:\/\/wa\.me\/5548999426466\?text=/);});
test("aprovação retorna senha gerada pelo servidor",async()=>assert.equal((await approveWhatsAppOrder(db,"abc")).ticket_number,7));
test("consultas retornam arrays",async()=>{assert.deepEqual(await listPendingWhatsAppOrders(db),[]);assert.deepEqual(await myWhatsAppOrders(db),[])});
test("falhas de banco são propagadas",async()=>{await assert.rejects(approveWhatsAppOrder({rpc:async()=>({error:new Error("Sem permissão")})},"abc"),/Sem permissão/)});

test("identifica o cliente antes de criar o pedido online",async()=>{
 const calls=[];
 const clientDb={rpc:async(name,args)=>{
  calls.push(name);
  if(name==="lacorte_online_my_customer_name")return {data:" Cliente Teste ",error:null};
  if(name==="lacorte_whatsapp_request")return {data:[{order_id:"abc",service_name:"Degradê",amount:45}],error:null};
  throw new Error("RPC inesperada: "+name);
 }};
 const result=await requestWhatsAppOrderForCustomer(clientDb,"corte");
 assert.deepEqual(calls,["lacorte_online_my_customer_name","lacorte_whatsapp_request"]);
 assert.equal(result.customerName,"Cliente Teste");
 assert.equal(result.order.order_id,"abc");
});

test("não cria pedido quando o nome do cliente não está disponível",async()=>{
 const calls=[];
 const clientDb={rpc:async(name)=>{calls.push(name);return {data:null,error:null}}};
 await assert.rejects(requestWhatsAppOrderForCustomer(clientDb,"corte"),/Nome do cliente não encontrado/);
 assert.deepEqual(calls,["lacorte_online_my_customer_name"]);
});

test("não cria pedido quando a consulta do nome falha",async()=>{
 const calls=[];
 const clientDb={rpc:async(name)=>{calls.push(name);return {data:null,error:new Error("Consulta indisponível")}}};
 await assert.rejects(requestWhatsAppOrderForCustomer(clientDb,"corte"),/Consulta indisponível/);
 assert.deepEqual(calls,["lacorte_online_my_customer_name"]);
});

test("a tela online identifica o cliente antes de criar pedidos individuais ou familiares",()=>{
 const page=readFileSync("online/index.html","utf8");
 assert.ok(page.includes("import {whatsappShareUrl,myWhatsAppOrders}"));
 const start=page.indexOf('el("pixStepNext").onclick');
 const end=page.indexOf('el("clearOrders").onclick',start);
 assert.ok(start>=0&&end>start);
 const handler=page.slice(start,end);
 const identity=handler.indexOf('lacorte_online_my_customer_name');
 const family=handler.indexOf('lacorte_whatsapp_request_family');
 const individual=handler.indexOf('lacorte_whatsapp_request_multi');
 assert.ok(identity>=0,"o cadastro precisa ser identificado antes do pedido");
 assert.ok(family>identity,"o pedido familiar só pode ser criado após a identificação");
 assert.ok(individual>identity,"o pedido individual só pode ser criado após a identificação");
 assert.match(handler,/Cadastro não encontrado/);
 assert.doesNotMatch(handler,/requestWhatsAppOrderForCustomer/);
});
