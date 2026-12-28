// The real Flutter client and the browser transport working on the same books.
//
// Runs apps/mobile/test/live_server_test.dart against this server, taking turns
// with a cookie session. Skipped when Flutter is not installed. Expected by hand:
//
//   Can costs 60, sells at 100. 50 in stock. Cash opens 1,000, bank 0.
//   Phone sells 12 at 100 less 50                    invoice 1,150, stock 38
//   Browser receives 400 cash                 owed 750, cash 1,400, gross 430
//   Phone reverses the payment, then the invoice  owed 0, cash 1,000, stock 50
//   Phone buys 10 kg of dana at 60 on credit, pays 200, makes 5 cans from
//     2.5 kg, removes 3 cans,
//     spends 100, moves 300 to the bank
//     recycles 20 kg of scrap into 18.125, makes 4 green cans from 3 + 2.25
//         stock 52, dana 7.5, cash 400, bank 300, owed to the supplier 400
//   Browser sells 10 at 100 on credit, takes 1,300 on account
//                                                    stock 42, cash 1,700
//   Phone allocates 1,000 of it (300 left), takes 4 back, 1 broken, and
//     refunds 150 of the 400               stock 45, cash 1,550, credit 550
//   Phone sends 7 of the 10 kg back: 420 against 400 owed
//                                             dana 0.5, supplier advance 20
//   Sales 600, cost 6 x 60 = 360, loss 60, expenses 100            profit 80
import test from 'node:test';
import assert from 'node:assert/strict';
import { actions, withLive } from './live-harness.mjs';
import { flutterMissing, runPhone } from './phone.mjs';

test('phone and browser agree with each other and with the arithmetic', { skip: flutterMissing && 'Flutter is not installed' }, () => withLive(async live => {
  const user = await live.user();
  const web = live.as(await live.signIn(user, 'web'));
  const headers = await live.signIn(user, 'native');
  const act = actions(web), named = (path, body) => act.post(path, body);
  const phone = phase => runPhone(live.base, headers, phase);
  const can = await named('/products', { name: 'Shared can', variant: 'PURE', sellingPrice: '100', costPrice: '60' });
  await act.opening(can.id, 50);
  await named('/products', { name: 'Green can', size: '5L', variant: 'RECYCLED' });
  await act.material('PURE_DANA', { name: 'Shared dana' }); await act.material('RECYCLED_DANA_INTERNAL', { name: 'Shared own' });
  await act.materialOpening((await act.material('SCRAP', { name: 'Shared scrap' })).id, '30');
  await act.materialOpening((await act.material('RECYCLED_DANA_PURCHASED', { name: 'Market' })).id, '10');
  const register = (name, kind, openingBalance) => named('/erp/registers/accounts',
    { requestId: crypto.randomUUID(), name, kind, openingBalance, openingDate: '2026-01-01' });
  const cash = await register('Shared cash', 'CASH', '1000'), bank = await register('Shared bank', 'BANK', '0');
  await named('/erp/registers/expense-categories', { name: 'Shared repairs' });
  const stock = async () => (await web('/finished-stock?search=Shared')).data[0].stock.quantity;
  const balance = async (scope, id) => Number((await web(`/erp/ledgers/${scope}/${id}`)).balance);

  await phone('1');
  const [listed] = (await web('/sales/invoices?status=UNPAID')).data;
  assert.equal(Number(listed.total), 1150);
  assert.equal(listed.customerName, 'Shared customer');
  assert.equal(await stock(), 38);
  await act.receipt(listed.id, '400', cash.id);

  await phone('2');
  assert.equal((await web('/sales/invoices/' + listed.id)).data.effectiveStatus, 'REVERSED');
  assert.equal(await stock(), 50);
  assert.equal(await balance('customers', listed.customerId), 0);
  assert.equal(await balance('accounts', cash.id), 1000);

  await phone('3');
  assert.equal(await stock(), 52);
  assert.equal(await balance('accounts', cash.id), 400);
  assert.equal(await balance('accounts', bank.id), 300);
  const { financial, positions } = await act.summary();
  assert.deepEqual([financial.sales, financial.purchases, financial.expenses, positions.receivable, positions.payable, positions.cash, positions.bank].map(Number),
    [0, 600, 100, 0, 400, 400, 300]);

  const sale = await act.invoice(listed.customerId, [{ productId: can.id, quantity: 10, rate: '100' }]);
  await act.transaction('CUSTOMER_PAYMENT', { customerId: listed.customerId, amount: '1300', accountId: cash.id });
  await phone('4');
  const { financial: f, positions: p } = await act.summary();
  assert.deepEqual([f.sales, f.cogs, f.inventoryLoss, f.net, f.purchases, p.cash, p.customerCredits, p.customerUnallocated, p.supplierAdvances].map(Number),
    [600, 360, 60, 80, 180, 1550, 550, 550, 20]);
  const { data: settled } = await web('/sales/invoices/' + sale.id);
  assert.deepEqual([settled.effectiveStatus, settled.returnStatus, settled.lines[0].returned, settled.allocations.length], ['PAID', 'PARTIAL', 4, 1]);
}));
