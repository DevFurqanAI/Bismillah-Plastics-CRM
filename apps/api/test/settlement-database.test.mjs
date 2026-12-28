// Business rules approved for 1.2: losses at standard cost, manual allocation,
// partial returns, opening credits, and documents that keep their details.
//
// Every figure here was worked out by hand from the entries beside it. None was
// read back from the application.
import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { actions, browser, daysAgo, native, today, withLive } from './live-harness.mjs';

const n = value => value === null ? null : Number(value);
async function start(live) {
  const owner = await live.user(), call = live.as(await live.signIn(owner, 'native')), act = actions(call);
  const get = path => call(path).then(result => result.data);
  const helpers = {
    get, code: async (path, body) => (await call(path, { method: 'POST', body: { requestId: randomUUID(), ...body }, status: 409 })).error.code,
    invoice: id => get('/sales/invoices/' + id), entry: id => get('/erp/transactions/' + id),
    saleReturn: (id, lines, extra = {}) => act.post(`/sales/invoices/${id}/returns`, { requestId: randomUUID(), date: today, notes: 'Returned', lines, ...extra }),
    billReturn: (id, lines, extra = {}) => act.post(`/erp/transactions/${id}/returns`, { requestId: randomUUID(), date: today, notes: 'Sent back', lines, ...extra }),
    allocate: (sourceId, items) => act.post('/erp/allocations', { requestId: randomUUID(), sourceId, items }),
    release: id => act.post(`/erp/allocations/${id}/release`, { requestId: randomUUID(), notes: 'Wrong invoice' }),
    pay: (customerId, amount, accountId) => act.transaction('CUSTOMER_PAYMENT', { customerId, amount, accountId }),
    open: (scope, id, side = 'documents') => call(`/erp/open-items/${scope}/${id}?side=${side}`),
    stock: async id => (await live.db.finishedStock.findUnique({ where: { productId: id } }))?.quantity ?? 0,
    cost: async (id, costPrice) => {
      const { name, revision } = await get('/products/' + id);
      return call('/products/' + id, { method: 'PATCH', body: { name, costPrice, revision } });
    },
  };
  return { call, act, owner, ...helpers };
}

/// Facts that must hold whatever has been entered, checked straight from the tables.
async function reconcile(live, { call, act }) {
  const { positions: p } = await act.summary();
  const near = (a, b, what) => assert.equal(Math.round(a * 100), Math.round(b * 100), what);
  near(n(p.receivable) - n(p.customerCredits), n(p.invoiceOutstanding) + n(p.customerOpening) - n(p.customerUnallocated), 'customer balances and documents');
  near(n(p.payable) - n(p.supplierAdvances), n(p.billOutstanding) + n(p.supplierOpening) - n(p.supplierUnallocated), 'supplier balances and documents');
  for (const [scope, model] of [['customers', 'customer'], ['suppliers', 'supplier']]) for (const { id } of await live.db[model].findMany()) {
    const items = await call(`/erp/open-items/${scope}/${id}`), ledger = await call(`/erp/ledgers/${scope}/${id}`);
    near(n(items.balance), n(items.owed) - n(items.unallocated), scope);
    near(n(items.balance), n(ledger.balance), scope + ' ledger');
  }
  const broken = await live.db.$queryRaw`
    SELECT 'stock' what, s.product_id::text id FROM finished_stock s WHERE s.quantity <> (SELECT sum(quantity) FROM stock_movements m WHERE m.product_id = s.product_id)
    UNION ALL SELECT 'material', m.id::text FROM materials m WHERE m.quantity <> coalesce((SELECT sum(quantity) FROM material_movements v WHERE v.material_id = m.id),0)
    UNION ALL SELECT 'credited', i.id::text FROM sale_invoices i WHERE i.credited <> coalesce((SELECT sum(amount) FROM payment_allocations a WHERE a.invoice_id = i.id AND a.released_on IS NULL),0)
    UNION ALL SELECT 'overdrawn', t.id::text FROM business_transactions t WHERE t.reverses_id IS NULL
      AND coalesce((SELECT sum(amount) FROM payment_allocations a WHERE a.source_id = t.id AND a.released_on IS NULL),0)
        + coalesce((SELECT sum(amount * CASE WHEN f.reverses_id IS NULL THEN 1 ELSE -1 END) FROM business_transactions f WHERE f.source_id = t.id AND f.kind IN ('CUSTOMER_REFUND','SUPPLIER_REFUND')),0) > t.amount AND t.kind <> 'PURCHASE'`;
  assert.deepEqual(broken, []);
}

test('FIN-04: damage is lost at the cost of the day it was recorded', () => withLive(async live => {
  const s = await start(live), { act } = s;
  const cash = await act.account('CASH', '10000'), customer = await act.customer(), category = await act.category();
  const a = await act.product({ costPrice: '60' }), unknown = await act.product();
  await act.opening(a.id, 100); await act.opening(unknown.id, 10);
  await act.invoice(customer.id, [{ productId: a.id, quantity: 10, rate: '100' }]);
  const damage = await act.transaction('DAMAGE', { productId: a.id, quantity: 5, notes: 'Cracked' });
  assert.equal(n(damage.lines[0].unitCost), 60);
  await act.transaction('EXPENSE', { categoryId: category.id, amount: '50', accountId: cash.id, notes: 'Repair' });
  const figures = async () => { const { financial: f, stock } = await act.summary(); return [f.sales, f.cogs, f.gross, f.inventoryLoss, f.expenses, f.net, stock.valuation].map(n); };
  // 1,000 - 600 = 400; less 300 lost and 50 spent = 50. The unknown product stops the valuation.
  assert.deepEqual(await figures(), [1000, 600, 400, 300, 50, 50, null]);
  await s.cost(unknown.id, '10');
  assert.deepEqual(await figures(), [1000, 600, 400, 300, 50, 50, 85 * 60 + 10 * 10]);

  await s.cost(a.id, '80');
  assert.deepEqual(await figures(), [1000, 600, 400, 300, 50, 50, 85 * 80 + 10 * 10], 'a new cost reprices the stock, not the past');
  const undone = await act.reverse(damage.id);
  assert.equal(n(undone.lines[0].unitCost), 60, 'reversed at the cost it was taken at');
  assert.deepEqual(await figures(), [1000, 600, 400, 0, 50, 350, 90 * 80 + 10 * 10]);
  await reconcile(live, s);
}));

test('FIN-04: a loss without a cost is unknown, not zero', () => withLive(async live => {
  const s = await start(live), { act } = s;
  const known = await act.product({ costPrice: '7.50' }), unknown = await act.product();
  await act.opening(known.id, 10); await act.opening(unknown.id, 10);
  await act.transaction('DAMAGE', { productId: known.id, quantity: 2, notes: 'Dropped' });
  const damage = await act.transaction('DAMAGE', { productId: unknown.id, quantity: 1, notes: 'Dropped' });
  let { financial: f } = await act.summary();
  assert.deepEqual([f.inventoryLoss, n(f.inventoryLossKnown), f.uncostedLosses, f.net], [null, 15, 1, null]);
  await s.cost(unknown.id, '4');
  ({ financial: f } = await act.summary());
  assert.deepEqual([f.inventoryLoss, f.uncostedLosses], [null, 1], 'a cost entered later is not applied to the past');
  // The way to correct it: reverse, and record it again now that the cost is known.
  await act.reverse(damage.id);
  await act.transaction('DAMAGE', { productId: unknown.id, quantity: 1, notes: 'Dropped' });
  ({ financial: f } = await act.summary());
  assert.deepEqual([n(f.inventoryLoss), f.uncostedLosses, n(f.net)], [19, 0, -19]);
}));

test('FIN-07: a payment is allocated by hand, in parts, across documents, and only once', () => withLive(async live => {
  const s = await start(live), { act } = s;
  const cash = await act.account('CASH', '0'), customer = await act.customer(), other = await act.customer(), product = await act.product({ costPrice: '1' });
  await act.opening(product.id, 1000);
  const sell = (quantity, to = customer) => act.invoice(to.id, [{ productId: product.id, quantity, rate: '10' }]);
  const first = await sell(30), second = await sell(50), theirs = await sell(5, other);
  const payment = await s.pay(customer.id, '600', cash.id);
  assert.deepEqual([payment.available, payment.allocations], ['600.00', []], 'it starts with no document chosen for it');

  const split = await s.allocate(payment.id, [{ invoiceId: first.id, amount: '300' }, { invoiceId: second.id, amount: '120.50' }]);
  assert.equal(split.available, '179.50');
  let [one, two] = [await s.invoice(first.id), await s.invoice(second.id)];
  assert.deepEqual([one.effectiveStatus, one.outstanding, one.acceptsPayment, n(one.received), n(one.credited)], ['PAID', '0.00', false, 0, 300]);
  assert.deepEqual([two.effectiveStatus, two.outstanding], ['PARTIALLY_PAID', '379.50']);
  assert.equal((await s.call('/sales/invoices?status=OPEN&customerId=' + customer.id)).data.length, 1);
  assert.equal((await s.call('/sales/invoices?status=PAID')).data[0].id, first.id);
  // The money came in once and the balance was settled once.
  assert.equal(n((await s.call('/erp/ledgers/accounts/' + cash.id)).balance), 600);
  const items = await s.open('customers', customer.id), credits = await s.open('customers', customer.id, 'credits');
  assert.deepEqual([items.balance, items.owed, items.unallocated].map(n), [200, 379.5, 179.5]);
  assert.deepEqual([items.data.map(row => row.id), credits.data.map(row => [row.id, n(row.remaining)])], [[second.id], [[payment.id, 179.5]]]);

  const refuse = (item, code, sourceId = payment.id) => s.code('/erp/allocations', { sourceId, items: [item] }).then(actual => assert.equal(actual, code));
  await refuse({ invoiceId: second.id, amount: '179.51' }, 'ALLOCATION_EXCEEDS_CREDIT');
  await refuse({ invoiceId: first.id, amount: '0.01' }, 'OVERPAYMENT');
  await refuse({ invoiceId: theirs.id, amount: '1' }, 'INVALID_ALLOCATION');
  const draft = await act.invoice(customer.id, [{ productId: product.id, quantity: 1, rate: '10' }], { draft: true });
  await refuse({ invoiceId: draft.id, amount: '1' }, 'INVALID_ALLOCATION');
  const gone = await sell(1); const reversal = await act.cancel(gone.id);
  for (const id of [gone.id, reversal.id]) await refuse({ invoiceId: id, amount: '1' }, 'INVALID_ALLOCATION');
  // One bad item undoes the whole request.
  assert.equal(await s.code('/erp/allocations', { sourceId: payment.id, items: [{ invoiceId: second.id, amount: '10' }, { invoiceId: theirs.id, amount: '10' }] }), 'INVALID_ALLOCATION');
  assert.equal((await s.invoice(second.id)).outstanding, '379.50');
  await act.receipt(second.id, '379.51', cash.id, {}, 409);
  assert.equal(await s.code(`/sales/invoices/${first.id}/cancel`, { date: today, notes: 'x' }), 'ALLOCATIONS_EXIST');

  const back = await s.release(split.allocations[0].id);
  assert.deepEqual([back.available, back.allocations.length, back.allocations.filter(row => row.releasedOn).length], ['479.50', 2, 1], 'the removed one stays on record');
  assert.equal((await s.invoice(first.id)).effectiveStatus, 'UNPAID');
  assert.equal(await s.code(`/erp/allocations/${split.allocations[0].id}/release`, { notes: 'again' }), 'INVALID_STATE');
  const audit = (await live.db.businessAudit.findMany({ where: { subjectId: payment.id }, orderBy: { createdAt: 'asc' } })).map(row => row.action);
  assert.deepEqual(audit, ['ALLOCATION_CREATE', 'ALLOCATION_RELEASE']);

  // Reversing the payment gives every document back its debt.
  await s.allocate(payment.id, [{ invoiceId: first.id, amount: '300' }]);
  await act.reverse(payment.id);
  [one, two] = [await s.invoice(first.id), await s.invoice(second.id)];
  assert.deepEqual([one.outstanding, two.outstanding], ['300.00', '500.00']);
  assert.ok(one.allocations.every(row => row.releasedOn));
  await refuse({ invoiceId: first.id, amount: '1' }, 'INVALID_ALLOCATION');
  assert.equal(n((await s.open('customers', customer.id)).balance), 800);
  await reconcile(live, s);
}));

test('FIN-07: supplier payments, and openings in both directions, allocate the same way', () => withLive(async live => {
  const s = await start(live), { act } = s;
  const bank = await act.account('BANK', '5000'), supplier = await act.supplier(), customer = await act.customer(), product = await act.product();
  await act.opening(product.id, 5);
  const bill = await act.transaction('PURCHASE', { supplierId: supplier.id, lines: [{ materialId: (await act.material()).id, quantity: '10', rate: '40' }] });
  const owed = await act.transaction('SUPPLIER_OPENING', { supplierId: supplier.id, amount: '250' });
  const payment = await act.transaction('SUPPLIER_PAYMENT', { supplierId: supplier.id, amount: '500', accountId: bank.id });
  const done = await s.allocate(payment.id, [{ documentId: owed.id, amount: '250' }, { documentId: bill.id, amount: '200' }]);
  assert.equal(done.available, '50.00');
  assert.deepEqual([(await s.entry(owed.id)).outstanding, (await s.entry(bill.id)).outstanding, (await s.entry(bill.id)).status], ['0.00', '200.00', 'PARTIALLY_PAID']);
  assert.equal((await s.call('/erp/transactions?kind=PURCHASE&status=OPEN')).data.length, 1);
  assert.equal(await s.code('/erp/transactions', { kind: 'SUPPLIER_PAYMENT', date: today, supplierId: supplier.id, billId: bill.id, amount: '200.01', accountId: bank.id }), 'OVERPAYMENT');
  for (const id of [owed.id, bill.id]) assert.equal(await s.code(`/erp/transactions/${id}/reverse`, { date: today, notes: 'x' }), 'ALLOCATIONS_EXIST');
  // A payment already tied to a bill has nothing left to allocate.
  const tied = await act.transaction('SUPPLIER_PAYMENT', { supplierId: supplier.id, billId: bill.id, amount: '10', accountId: bank.id });
  assert.equal(tied.available, null);
  assert.equal(await s.code('/erp/allocations', { sourceId: tied.id, items: [{ documentId: bill.id, amount: '1' }] }), 'INVALID_ALLOCATION');

  const credit = await act.transaction('CUSTOMER_OPENING_CREDIT', { customerId: customer.id, amount: '75' });
  assert.equal(credit.available, '75.00');
  const invoice = await act.invoice(customer.id, [{ productId: product.id, quantity: 1, rate: '100' }]);
  await s.allocate(credit.id, [{ invoiceId: invoice.id, amount: '75' }]);
  assert.equal((await s.invoice(invoice.id)).outstanding, '25.00');
  const { positions: p } = await act.summary();
  assert.deepEqual([p.bank, p.payable, p.billOutstanding, p.supplierUnallocated, p.receivable].map(n), [4490, 140, 190, 50, 25]);
  await reconcile(live, s);
}));

test('FIN-08: part of a sale comes back at the price, discount, charges and cost it went out at', () => withLive(async live => {
  const s = await start(live), { act } = s;
  const cash = await act.account('CASH', '1000'), customer = await act.customer();
  const a = await act.product({ costPrice: '20' }), b = await act.product({ costPrice: '30' });
  await act.opening(a.id, 10); await act.opening(b.id, 10);
  // 3 x 33.33 + 2 x 50 = 199.99, less 10, plus 5 = 194.99. Each product carries half of the discount and charges.
  const sale = await act.invoice(customer.id, [{ productId: a.id, quantity: 3, rate: '33.33' }, { productId: b.id, quantity: 2, rate: '50' }], { discount: '10', charges: '5' });
  await act.receipt(sale.id, '150', cash.id);
  await s.cost(a.id, '99'); await s.cost(b.id, '99');
  const line = id => sale.lines.find(row => row.productId === id).id;
  const quote = (await s.call(`/sales/invoices/${sale.id}/return-quote`, { method: 'POST', status: 200, body: { lines: [{ lineId: line(a.id), quantity: 1 }] } })).data;
  // 33.33 - 1.67 + 0.83
  assert.deepEqual([quote.amount, quote.appliedToBalance, quote.excess], ['32.49', '32.49', '0.00']);

  const good = await s.saleReturn(sale.id, [{ lineId: line(a.id), quantity: 1 }]);
  assert.deepEqual([good.kind, good.amount, good.available, n(good.lines[0].unitCost), good.invoice.id], ['SALE_RETURN', '32.49', '0.00', 20, sale.id]);
  let now = await s.invoice(sale.id);
  assert.deepEqual([now.outstanding, now.returnStatus, now.acceptsReturn, now.reversible, now.lines.find(row => row.productId === a.id).returned], ['12.50', 'PARTIAL', true, false, 1]);
  assert.deepEqual([now.total, n(now.received)], ['194.99', 150], 'the invoice itself is untouched');

  // One B back, broken: 50 - 2.50 + 1.25 = 48.75. 12.50 clears the invoice, 36.25 is over; 20 is handed back.
  assert.equal(await s.code(`/sales/invoices/${sale.id}/returns`, { date: today, notes: 'x', lines: [{ lineId: line(b.id), quantity: 1 }], refund: '36.26', accountId: cash.id }), 'REFUND_EXCEEDS_CREDIT');
  const broken = await s.saleReturn(sale.id, [{ lineId: line(b.id), quantity: 1, damagedQuantity: 1 }], { refund: '20', accountId: cash.id });
  assert.deepEqual([broken.amount, broken.available, broken.refunds.map(row => n(row.amount))], ['48.75', '16.25', [20]]);
  now = await s.invoice(sale.id);
  assert.deepEqual([now.outstanding, now.effectiveStatus], ['0.00', 'PAID']);
  assert.deepEqual([await s.stock(a.id), await s.stock(b.id)], [8, 8], 'the broken one is not for sale');
  const { financial: f, positions: p, cashFlow } = await act.summary();
  // Sold 194.99 - 81.24; cost 120 - 20 - 30; loss 30.
  assert.deepEqual([f.sales, f.returns, f.discounts, f.cogs, f.gross, f.inventoryLoss, f.net].map(n), [113.75, 81.24, 5.83, 70, 43.75, 30, 13.75]);
  assert.deepEqual([p.cash, p.receivable, p.customerCredits, p.invoiceOutstanding, p.customerUnallocated].map(n), [1130, 0, 16.25, 0, 16.25]);
  assert.deepEqual(cashFlow.map(row => [row.label, n(row.amount)]), [['CUSTOMER_RECEIPT', 150], ['CUSTOMER_REFUND', -20]]);
  const products = (await s.call('/erp/reports/breakdown?group=product-sales')).data;
  assert.equal(Math.round(products.reduce((sum, row) => sum + n(row.net), 0) * 100), 11375);
  assert.equal(n((await s.call('/erp/reports/breakdown?group=customer-sales')).data[0].amount), 113.75);

  for (const [productId, quantity] of [[a.id, 3], [b.id, 2]]) {
    assert.equal(await s.code(`/sales/invoices/${sale.id}/returns`, { date: today, notes: 'x', lines: [{ lineId: line(productId), quantity }] }), 'RETURN_EXCEEDS');
  }
  // The rest of A, one at a time: 32.51 then 32.49, so three make 97.49 exactly.
  assert.equal((await s.saleReturn(sale.id, [{ lineId: line(a.id), quantity: 1 }])).amount, '32.51');
  const last = await s.saleReturn(sale.id, [{ lineId: line(a.id), quantity: 1 }, { lineId: line(b.id), quantity: 1 }]);
  assert.equal(last.amount, '81.24');
  now = await s.invoice(sale.id);
  assert.deepEqual([now.returnStatus, now.acceptsReturn], ['FULL', false]);
  assert.equal(n((await act.summary()).financial.sales), 0, 'everything back means nothing sold, to the paisa');

  // Undoing a return: its refund first, then stock, loss and debt all go back.
  assert.equal(await s.code(`/erp/transactions/${broken.id}/reverse`, { date: today, notes: 'x' }), 'REFUNDS_EXIST');
  await act.reverse(broken.refunds[0].id);
  await act.reverse(broken.id);
  assert.equal(await s.stock(b.id), 9, 'the broken unit had never entered stock');
  assert.equal(n((await act.summary()).financial.inventoryLoss), 0);
  now = await s.invoice(sale.id);
  assert.deepEqual([now.outstanding, now.lines.find(row => row.productId === b.id).returned], ['12.50', 1]);
  // Returned again it is worth the same, although another return came between.
  assert.equal((await s.saleReturn(sale.id, [{ lineId: line(b.id), quantity: 1 }])).amount, '48.75');
  await reconcile(live, s);
}));

test('FIN-08: part of a purchase goes back at the price it was billed at', () => withLive(async live => {
  const s = await start(live), { act } = s;
  const bank = await act.account('BANK', '1000'), supplier = await act.supplier(), product = await act.product({ variant: 'PURE', costPrice: '25' }), dana = await act.material();
  // 10 x 20 = 200, less 10, plus 4 = 194. 100 is paid.
  const bill = await act.transaction('PURCHASE', { supplierId: supplier.id, lines: [{ materialId: dana.id, quantity: '10', rate: '20' }], discount: '10', charges: '4', paid: '100', accountId: bank.id });
  // 6 back: 120 - 6 + 2.40 = 116.40. 94 clears the bill, 22.40 is over, 10 is refunded.
  const back = await s.billReturn(bill.id, [{ lineId: bill.supplies[0].id, quantity: '6' }], { refund: '10', accountId: bank.id });
  assert.deepEqual([back.kind, n(back.amount), back.available, back.source.id, n(back.supplies[0].quantity)], ['PURCHASE_RETURN', 116.4, '12.40', bill.id, -6]);
  const now = await s.entry(bill.id);
  assert.deepEqual([now.outstanding, now.returnStatus, now.reversible, n(now.supplies[0].returned), n(now.amount)], ['0.00', 'PARTIAL', false, 6, 194]);
  const { financial: f, positions: p } = await act.summary();
  assert.deepEqual([f.purchases, f.net, f.inventoryLoss, p.bank, p.payable, p.supplierAdvances].map(n), [77.6, 0, 0, 910, 0, 12.4]);
  assert.equal(n((await s.call('/erp/reports/breakdown?group=supplier-purchases')).data[0].amount), 77.6);

  // Three of the last four are used, so four cannot go back; nothing is left half done.
  await act.transaction('PRODUCTION', { productId: product.id, quantity: 5, materials: [{ materialId: dana.id, quantity: '3' }] });
  const count = () => Promise.all([live.db.businessTransaction.count(), live.db.materialMovement.count(), live.db.paymentAllocation.count(), live.db.erpRequest.count()]);
  const before = await count();
  assert.equal(await s.code(`/erp/transactions/${bill.id}/returns`, { date: today, notes: 'x', lines: [{ lineId: bill.supplies[0].id, quantity: '4' }] }), 'INSUFFICIENT_STOCK');
  assert.deepEqual(await count(), before);
  // The advance settles the next bill, or is refunded later.
  const next = await act.transaction('PURCHASE', { supplierId: supplier.id, lines: [{ materialId: dana.id, quantity: '1', rate: '10' }] });
  await s.allocate(back.id, [{ documentId: next.id, amount: '10' }]);
  assert.equal(await s.code('/erp/transactions', { kind: 'SUPPLIER_REFUND', date: today, sourceId: back.id, amount: '2.41', accountId: bank.id }), 'REFUND_EXCEEDS_CREDIT');
  await act.transaction('SUPPLIER_REFUND', { sourceId: back.id, amount: '2.40', accountId: bank.id });
  assert.equal((await s.entry(back.id)).available, '0.00');
  assert.equal(n((await act.summary()).positions.bank), 912.4);
  await reconcile(live, s);
}));

test('openings point either way, stay out of trading, and are corrected on the record', () => withLive(async live => {
  const s = await start(live), { act } = s;
  const cash = await act.account('CASH', '500'), bank = await act.account('BANK', '900');
  const [owing, inCredit] = [await act.customer(), await act.customer()], [owed, prepaid] = [await act.supplier(), await act.supplier()];
  const product = await act.product({ costPrice: '10' });
  await act.opening(product.id, 40);
  await act.transaction('CUSTOMER_OPENING', { customerId: owing.id, amount: '300' });
  const credit = await act.transaction('CUSTOMER_OPENING_CREDIT', { customerId: inCredit.id, amount: '80' });
  await act.transaction('SUPPLIER_OPENING', { supplierId: owed.id, amount: '200' });
  await act.transaction('SUPPLIER_OPENING_ADVANCE', { supplierId: prepaid.id, amount: '60' });
  await act.transaction('ACCOUNT_OPENING_CORRECTION', { accountId: cash.id, amount: '50', direction: 'DECREASE', notes: 'Counted again' });
  const wrong = await act.transaction('ACCOUNT_OPENING_CORRECTION', { accountId: bank.id, amount: '100', direction: 'INCREASE', notes: 'Statement' });
  const { financial: f, positions: p, cashFlow, stock } = await act.summary();
  assert.deepEqual([f.sales, f.purchases, f.expenses, f.cogs, f.inventoryLoss, f.net].map(n), [0, 0, 0, 0, 0, 0]);
  assert.deepEqual([p.receivable, p.customerCredits, p.payable, p.supplierAdvances, p.cash, p.bank, stock.valuation].map(n), [300, 80, 200, 60, 450, 1000, 400]);
  assert.deepEqual(cashFlow, [], 'an opening is not money received or spent');
  assert.equal(n((await s.call('/erp/ledgers/customers/' + inCredit.id)).balance), -80);

  await act.transaction('CUSTOMER_OPENING', { customerId: inCredit.id, amount: '10' }, 409);
  await act.reverse(credit.id);
  await act.transaction('CUSTOMER_OPENING', { customerId: inCredit.id, amount: '10' });
  await act.reverse(wrong.id);
  assert.equal(n((await act.summary()).positions.bank), 900);
  assert.equal(n((await s.call('/erp/ledgers/customers/' + inCredit.id)).balance), 10);
  assert.equal((await s.call('/erp/ledgers/customers/' + inCredit.id)).data.length, 3, 'the mistake and its correction both show');
  await act.transaction('ACCOUNT_OPENING_CORRECTION', { accountId: cash.id, amount: '451', direction: 'DECREASE', notes: 'Too much' }, 409);
  await reconcile(live, s);
}));

test('a document keeps the details it was issued with', () => withLive(async live => {
  const s = await start(live), { act, call } = s;
  const settings = (body, revision) => call('/erp/settings', { method: 'PATCH', body: { ...body, revision } });
  const old = { name: 'Bismillah Plastics', address: '1 Old Road', phone: '0300 1', email: '', invoiceFooter: 'Goods once sold…' };
  const { data: { revision } } = await settings(old, 0);
  const customer = await act.post('/customers', { name: 'Hamid Traders', address: '5 Market', city: 'Lahore', phone: '0321 5' }), supplier = await act.supplier();
  const cash = await act.account('CASH', '100'), product = await act.product();
  await act.opening(product.id, 10);
  const lines = [{ productId: product.id, quantity: 1, rate: '10' }];
  const invoice = await act.invoice(customer.id, lines, { received: '5', accountId: cash.id }), draft = await act.invoice(customer.id, lines, { draft: true });
  const bill = await act.transaction('PURCHASE', { supplierId: supplier.id, lines: [{ materialId: (await act.material()).id, quantity: '1', rate: '10' }] });
  assert.equal(draft.issuedAs, null, 'a draft has not been issued');

  await settings({ ...old, name: 'Bismillah Industries', address: '2 New Road', invoiceFooter: '' }, revision);
  await call('/customers/' + customer.id, { method: 'PATCH', body: { name: 'Hamid & Sons', address: '9 Mall', city: 'Lahore', phone: '0321 5', revision: customer.revision } });
  const seen = { business: { name: 'Bismillah Plastics', address: '1 Old Road', phone: '0300 1', email: '', footer: 'Goods once sold…' },
    party: { name: 'Hamid Traders', address: '5 Market', city: 'Lahore', phone: '0321 5', email: '' } };
  const then = await s.invoice(invoice.id);
  assert.deepEqual([then.issuedAs, then.customerName, then.receipts[0].issuedAs], [seen, 'Hamid Traders', seen]);
  assert.equal((await s.entry(bill.id)).issuedAs.business.address, '1 Old Road');
  const issued = await act.post(`/sales/invoices/${draft.id}/issue`, { requestId: randomUUID() });
  assert.deepEqual([issued.issuedAs.business.name, issued.issuedAs.party.address, issued.customerName], ['Bismillah Industries', '9 Mall', 'Hamid & Sons'], 'details are fixed at issue, not when drafted');
  // A record from before details were kept says so instead of guessing.
  await live.db.$executeRaw`UPDATE sale_invoices SET issued_as = NULL WHERE id = ${invoice.id}::uuid`;
  assert.equal((await s.invoice(invoice.id)).issuedAs, null);
}));

test('lost replies and simultaneous requests cannot allocate, return or refund twice', () => withLive(async live => {
  const s = await start(live), { act, owner } = s;
  const web = live.as(await live.signIn(owner, 'web'));
  const cash = await act.account('CASH', '1000'), customer = await act.customer(), product = await act.product({ costPrice: '5' });
  await act.opening(product.id, 100);
  const sell = quantity => act.invoice(customer.id, [{ productId: product.id, quantity, rate: '10' }]);
  const [first, second] = [await sell(10), await sell(10)], payment = await s.pay(customer.id, '100', cash.id);
  const race = async bodies => {
    const replies = await Promise.all(bodies.map(([path, body, headers]) => live.send(path, { method: 'POST', headers, body })));
    return replies.map(reply => reply.status).sort();
  };
  const phone = await live.signIn(owner, 'native'), browserHeaders = await live.signIn(owner, 'web');
  const all = invoiceId => ({ requestId: randomUUID(), sourceId: payment.id, items: [{ invoiceId, amount: '100' }] });
  assert.deepEqual(await race([['/erp/allocations', all(first.id), phone], ['/erp/allocations', all(second.id), browserHeaders], ['/erp/allocations', all(second.id), phone]]), [201, 409, 409]);
  assert.equal((await s.entry(payment.id)).available, '0.00');

  // The same document, from two payments at once.
  const open = (await s.invoice(first.id)).outstanding === '0.00' ? second : first;
  const [x, y] = [await s.pay(customer.id, '80', cash.id), await s.pay(customer.id, '80', cash.id)];
  const part = sourceId => ({ requestId: randomUUID(), sourceId, items: [{ invoiceId: open.id, amount: '80' }] });
  assert.deepEqual(await race([['/erp/allocations', part(x.id), phone], ['/erp/allocations', part(y.id), browserHeaders]]), [201, 409]);
  assert.equal((await s.invoice(open.id)).outstanding, '20.00');

  // The same submission sent again, together and later, is one return.
  const body = { requestId: randomUUID(), date: today, notes: 'Back', lines: [{ lineId: open.lines[0].id, quantity: 6 }], refund: '40', accountId: cash.id };
  const path = `/sales/invoices/${open.id}/returns`;
  assert.deepEqual(await race([[path, body, phone], [path, body, phone], [path, body, phone]]), [201, 201, 201]);
  await act.post(path, body);
  assert.deepEqual([(await s.invoice(open.id)).returns.length, await live.db.businessTransaction.count({ where: { kind: 'CUSTOMER_REFUND' } }), await s.stock(product.id)], [1, 1, 86]);
  assert.equal(await s.code(path, { ...body, refund: '39' }), 'REQUEST_REUSED');
  // Different submissions compete for the last four units.
  const again = () => ({ requestId: randomUUID(), date: today, notes: 'Back', lines: [{ lineId: open.lines[0].id, quantity: 3 }] });
  assert.deepEqual(await race([[path, again(), phone], [path, again(), browserHeaders]]), [201, 409]);
  const { data: status } = await web('/erp/requests/' + body.requestId);
  assert.deepEqual([status.committed, status.action], [true, 'SALE_RETURN']);
  await reconcile(live, s);
}));

test('bad return, refund and allocation requests are refused', () => withLive(async live => {
  const s = await start(live), { act, call } = s;
  const cash = await act.account('CASH', '1000'), customer = await act.customer(), product = await act.product();
  await act.opening(product.id, 10, daysAgo(5));
  const sale = await act.invoice(customer.id, [{ productId: product.id, quantity: 2, rate: '10' }], { date: daysAgo(1) }), path = `/sales/invoices/${sale.id}/returns`;
  const lineId = sale.lines[0].id, base = { date: today, notes: 'Back', lines: [{ lineId, quantity: 1 }] };
  for (const change of [{ lines: [] }, { lines: [{ lineId, quantity: 0 }] }, { lines: [{ lineId, quantity: 1.5 }] }, { lines: [{ lineId, quantity: 1, damagedQuantity: 2 }] },
    { lines: [{ lineId, quantity: 1 }, { lineId, quantity: 1 }] }, { notes: ' ' }, { refund: '5' }, { accountId: cash.id }, { refund: '-5', accountId: cash.id }]) {
    await call(path, { method: 'POST', status: 400, body: { requestId: randomUUID(), ...base, ...change } });
  }
  assert.equal(await s.code(path, { ...base, date: daysAgo(2) }), 'RETURN_DATE');
  assert.equal(await s.code(path, { ...base, lines: [{ lineId: randomUUID(), quantity: 1 }] }), 'INVALID_RETURN');
  assert.equal(await s.code(path, { ...base, refund: '10', accountId: cash.id }), 'REFUND_EXCEEDS_CREDIT', 'an unpaid sale has nothing to refund');
  const reversal = await act.cancel(sale.id);
  for (const id of [sale.id, reversal.id]) assert.equal(await s.code(`/sales/invoices/${id}/returns`, base), 'INVALID_STATE');
  const payment = await s.pay(customer.id, '10', cash.id), items = [{ invoiceId: sale.id, amount: '1' }];
  for (const body of [{ items: [] }, { items: [{ amount: '1' }] }, { items: [{ ...items[0], documentId: payment.id }] }, { items: [{ invoiceId: sale.id, amount: '0' }] }, { items: [items[0], items[0]] }]) {
    await call('/erp/allocations', { method: 'POST', status: 400, body: { requestId: randomUUID(), sourceId: payment.id, ...body } });
  }
  // Returns are made from their document, never typed in as a plain transaction.
  await call('/erp/transactions', { method: 'POST', status: 400, body: { requestId: randomUUID(), kind: 'SALE_RETURN', date: today, customerId: customer.id, amount: '5' } });
  assert.equal((await live.send('/erp/allocations', { method: 'POST', headers: { ...native }, body: {} })).status, 401);
  assert.equal((await live.send(path, { method: 'POST', headers: { ...browser }, body: {} })).status, 401);
}));
