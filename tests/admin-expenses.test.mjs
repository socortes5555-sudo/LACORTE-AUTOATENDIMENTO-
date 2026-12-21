import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { runInNewContext } from 'node:vm';

const admin = readFileSync('admin.js', 'utf8');
const start = admin.indexOf('function expenseMonthSummary');
const end = admin.indexOf('async function renderAdminExpenses',start);
const summary = runInNewContext(admin.slice(start,end) + '\nexpenseMonthSummary');
const meSummary = runInNewContext(admin.slice(start,end) + '\nsummarizeMeReceipts');

test('reserva do ME usa só Pix, crédito e débito, inclusive em pagamentos divididos', () => {
  const rows = [
    {id:'mixed',payment_method:'pix',total_amount:'100.00'},
    {id:'legacy',payment_method:'credito',total_amount:'37.50'},
    {id:'cash',payment_method:'dinheiro',total_amount:'50.00'}
  ];
  const lines = {mixed:[{payment_method:'pix',amount:'75.00'},{payment_method:'dinheiro',amount:'25.00'}]};
  const sales = [{payment_method:'debito',total_amount:'9.99'}];
  const plans = [{payment_method:'Pix',monthly_price:'50.00'},{payment_method:'Cartão',monthly_price:'20.00'},{payment_method:'Dinheiro',monthly_price:'30.00'}];
  const result = meSummary(rows,lines,sales,plans);
  assert.deepEqual({...result.receivedByMethod},{pix:12500,credito:3750,debito:999,dinheiro:10500,cartao:2000,nao_identificado:0});
  assert.equal(result.totalCents,29749);
  assert.equal(result.reserveCents,1035);
  assert.equal(result.afterReserveCents,28714);
  assert.equal(result.creditFeeCents,118);
  assert.equal(result.debitFeeCents,14);
  assert.equal(result.cardFeeCents,132);
  assert.equal(result.afterAllFeesCents,28582);
});

test('taxa da máquina é arredondada por pagamento confirmado', () => {
  const sales = [{payment_method:'debito',total_amount:'0.37'},{payment_method:'debito',total_amount:'0.37'}];
  const result = meSummary([],{},sales);
  assert.equal(result.debitFeeCents,2);
  assert.equal(result.creditFeeCents,0);
});

test('saídas seguem a data do pagamento e contas fixas seguem o mês de referência', () => {
  const bills = [{id:'rent',amount_cents:85000},{id:'internet',amount_cents:9990}];
  const rows = [
    {paid_on:'2026-12-10',amount_cents:400},
    {fixed_bill_id:'rent',bill_month:'2026-12-01',paid_on:'2027-01-01',amount_cents:85000},
    {fixed_bill_id:'internet',bill_month:'2026-11-01',paid_on:'2026-12-02',amount_cents:9990}
  ];

  const december = summary(rows,bills,'2026-12-01','2026-12-31');
  assert.equal(december.paidCents,10390);
  assert.deepEqual({...december.paidByCategory},{fixed:9990,variable:0,standalone:400});
  assert.equal(december.pendingCents,9990);
  assert.equal(december.paymentsByBill.get('rent').paid_on,'2027-01-01');

  const january = summary(rows,bills,'2027-01-01','2027-01-31');
  assert.equal(january.paidCents,85000);
  assert.equal(january.pendingCents,94990);
});

test('conta variável entra uma vez no previsto e sua baixa só entra na data paga', () => {
  const variableBills = [
    {amount_cents:17000,payment:null},
    {amount_cents:24500,payment:{variable_bill_id:'energy',amount_cents:23000,paid_on:'2027-01-02'}}
  ];
  const december = summary([],[],'2026-12-01','2026-12-31',variableBills);
  assert.equal(december.pendingCents,17000);
  assert.equal(december.paidCents,0);
  assert.deepEqual({...december.paidByCategory},{fixed:0,variable:0,standalone:0});

  const january = summary([variableBills[1].payment],[],'2027-01-01','2027-01-31');
  assert.equal(january.paidCents,23000);
  assert.deepEqual({...january.paidByCategory},{fixed:0,variable:23000,standalone:0});
  assert.equal(january.pendingCents,0);
});
