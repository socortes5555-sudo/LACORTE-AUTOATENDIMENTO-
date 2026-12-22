import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

const admin = readFileSync('admin.js', 'utf8');
const helperStart = admin.indexOf('function summarizeAdminProductSales');
const helperEnd = admin.indexOf('\nconst productSaleDay', helperStart);
const helper = admin.slice(helperStart, helperEnd);

test('relatórios consultam os snapshots históricos dos produtos vendidos', () => {
  assert.match(admin, /db\.from\("lacorte_queue_product_items"\)\.select\("queue_id,product_name_snapshot,sku_snapshot,quantity,unit_price,line_total,commission_percent_snapshot"\)/);
  assert.match(admin, /lookups\[3\]\.error/);
  assert.match(admin, /productItemsByQueue/);
});

test('faturamento dos atendimentos permanece unificado e os produtos mantêm o rateio interno', () => {
  assert.match(helper, /row\.gross_amount \?\? row\.total_amount/);
  assert.match(helper, /row\.discount_amount/);
  assert.match(helper, /item\.line_total/);
  assert.match(helper, /netFactor/);
  assert.match(admin, /grossRevenue/);
  assert.match(admin, /revenue/);
  assert.doesNotMatch(admin, /serviceGrossRevenue|serviceNetRevenue/);
});

test('os relatórios usam nome, preço e quantidade históricos, sem consultar o catálogo atual', () => {
  assert.match(helper, /product_name_snapshot/);
  assert.match(helper, /item\.quantity/);
  assert.match(helper, /item\.unit_price/);
  assert.doesNotMatch(helper, /lacorte_products|stock_quantity/);
});

test('o histórico mostra total unificado e separa serviços e produtos apenas em Detalhes', () => {
  assert.match(admin, /const serviceTotal = items\\.reduce/);
  assert.match(admin, /const productTotal = soldProducts\\.reduce/);
  assert.match(admin, /admin-history-ticket/);
  assert.match(admin, /Composição do total/);
  assert.match(admin, /money\\(serviceTotal\\)/);
  assert.match(admin, /money\\(productTotal\\)/);
  assert.match(admin, /aria-label="Serviços realizados"/);
  assert.match(admin, /aria-label="Produtos vendidos"/);
  assert.doesNotMatch(admin, /admin-history-services/);
  assert.doesNotMatch(admin, /soldProductQuantity|itemSummary/);
});
test('o painel apresenta ranking e lista de produtos vendidos no período', () => {
  assert.match(admin, /PRODUTOS VENDIDOS NO PERÍODO/);
  assert.match(admin, /PRODUTOS MAIS VENDIDOS/);
  assert.match(admin, /productSales\.items\.slice\(0,8\)/);
  assert.match(admin, /Nenhum produto vendido neste período/);
});


test('a composição soma vendas avulsas e rateia o desconto sem perder centavos', () => {
  const summarize = runInNewContext(helper + '\nsummarizeAdminProductSales');
  const result = summarize(
    [{id:'comanda',gross_amount:80,total_amount:72,discount_amount:8}],
    {comanda:[
      {product_name_snapshot:'Gel',quantity:1,line_total:15.05},
      {product_name_snapshot:'Gel',quantity:1,line_total:19.95}
    ]},
    [{product_name:'Gel',quantity:2,total_amount:70}]
  );
  assert.equal(result.gross,105);
  assert.equal(result.net,101.5);
  assert.equal(result.quantity,4);
  assert.equal(142-result.net,40.5);
});
