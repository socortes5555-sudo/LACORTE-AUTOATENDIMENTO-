import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { runInNewContext } from 'node:vm';

const admin = readFileSync('admin.js', 'utf8');
const start = admin.indexOf('function expenseMonthSummary');
const end = admin.indexOf('async function renderAdminExpenses',start);
const summary = runInNewContext(admin.slice(start,end) + '\nexpenseMonthSummary');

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
