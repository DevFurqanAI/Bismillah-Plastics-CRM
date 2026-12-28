// Stage 2 and 3: financial fixture, as-of reporting, corrections, lost replies.
import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { actions, daysAgo, native, today, withLive } from './live-harness.mjs';

const n = value => value === null ? null : Number(value);

/// Every expected figure below was worked out by hand from this list, not read
/// back from the application.
///
///   Cash opens 100,000; bank opens 0.  A opens 100 units (cost 60), B 50 (cost 25).
///   Buy 40 A at 60 on credit, less 100, plus 50                 bill   2,350
///   Pay the supplier 1,000 cash against it                      owed   1,350
///   Produce 30 B; damage 5 A                                     loss     300
///   Sell 20 A at 100 and 10 B at 45, less 60, plus 10           sale   2,400
///     cost of goods 20*60 + 10*25 = 1,450
///   Receive 900 cash on it; receive another 200, then reverse that
///   General customer payment 300 cash (not against the invoice)
///   Sell 1 B at 45 and reverse it
///   Expense 400 cash; move 5,000 cash to bank; owner adds 2,000 bank, draws 700 cash
test('financial fixture: statements match independently calculated results', () => withLive(async live => {
  const call = live.as(await live.signIn(await live.user(), 'native')), act = actions(call);
  const cash = await act.account('CASH', '100000'), bank = await act.account('BANK', '0');
  const customer = await act.customer(), supplier = await act.supplier(), category = await act.category();
  const a = await act.product({ costPrice: '60' }), b = await act.product({ variant: 'PURE', costPrice: '25' });
  await act.opening(a.id, 100); await act.opening(b.id, 50);
  const dana = await act.material();
  const bill = await act.transaction('PURCHASE', { supplierId: supplier.id, lines: [{ materialId: dana.id, quantity: '40', rate: '60' }], discount: '100', charges: '50' });
  await act.transaction('SUPPLIER_PAYMENT', { supplierId: supplier.id, billId: bill.id, amount: '1000', accountId: cash.id });
  await act.transaction('PRODUCTION', { productId: b.id, quantity: 30, materials: [{ materialId: dana.id, quantity: '12.75' }] });
  await act.transaction('DAMAGE', { productId: a.id, quantity: 5, notes: 'Cracked' });
  const sale = await act.invoice(customer.id, [{ productId: a.id, quantity: 20, rate: '100' }, { productId: b.id, quantity: 10, rate: '45' }], { discount: '60', charges: '10' });
  await act.receipt(sale.id, '900', cash.id);
  const mistake = await act.receipt(sale.id, '200', cash.id);
  await act.post(`/sales/receipts/${mistake.id}/reverse`, { requestId: randomUUID(), date: today, notes: 'Entered twice' });
  await act.transaction('CUSTOMER_PAYMENT', { customerId: customer.id, amount: '300', accountId: cash.id });
  const returned = await act.invoice(customer.id, [{ productId: b.id, quantity: 1, rate: '45' }]);
  await act.cancel(returned.id);
  await act.transaction('EXPENSE', { categoryId: category.id, amount: '400', accountId: cash.id, notes: 'Repair' });
  await act.transaction('TRANSFER', { accountId: cash.id, destinationId: bank.id, amount: '5000' });
  await act.transaction('CONTRIBUTION', { accountId: bank.id, amount: '2000' });
  await act.transaction('WITHDRAWAL', { accountId: cash.id, amount: '700' });

  const { financial, positions, stock, cashFlow, asOf } = await act.summary();
  assert.equal(asOf, today);
  assert.deepEqual([financial.sales, financial.returns, financial.purchases, financial.expenses, financial.cogs, financial.gross, financial.inventoryLoss, financial.net].map(n),
    [2400, 45, 2350, 400, 1450, 950, 5 * 60, 950 - 300 - 400], 'transfers and owner money must not touch profit');
  assert.deepEqual([positions.cash, positions.bank].map(n), [100000 - 1000 + 900 + 300 - 400 - 5000 - 700, 7000]);
  assert.deepEqual([positions.receivable, positions.payable, positions.invoiceOutstanding, positions.billOutstanding].map(n), [1200, 1350, 1500, 1350],
    'the general payment lowers the balance but settles no invoice');
  assert.deepEqual([positions.invoiceCount, positions.billCount], [1, 1]);
  assert.deepEqual([n(stock.quantity), n(stock.valuation)], [75 + 70, 75 * 60 + 70 * 25], 'materials are not finished stock and are not valued');
  assert.equal(cashFlow.reduce((sum, row) => sum + n(row.amount), 0), 900 + 300 - 1000 - 400 + 2000 - 700);
  const level = async id => (await live.db.finishedStock.findUnique({ where: { productId: id } })).quantity;
  assert.deepEqual([await level(a.id), await level(b.id)], [75, 70]);
  assert.equal(n((await call('/materials/' + dana.id)).data.quantity), 27.25);
  // Ledgers, registers and account detail agree with the dashboard.
  for (const [scope, id, expected] of [['customers', customer.id, 1200], ['suppliers', supplier.id, 1350], ['accounts', cash.id, 94100], ['accounts', bank.id, 7000]]) {
    const ledger = await call(`/erp/ledgers/${scope}/${id}?pageSize=100`);
    assert.equal(n(ledger.balance), expected);
    assert.equal(n(ledger.data.at(-1).balance), expected, 'the running balance ends at the closing balance');
    if (scope === 'accounts') assert.equal(n((await call('/erp/registers/accounts/' + id)).data.balance), expected);
  }
  const net = (await call('/erp/reports/breakdown?group=product-sales')).data.reduce((sum, row) => sum + Math.round(n(row.net) * 100), 0);
  assert.equal(net, 240000);
}));

test('FIN-06: balances and stock are stated as of the end date, period figures for the period', () => withLive(async live => {
  const call = live.as(await live.signIn(await live.user())), act = actions(call);
  const cash = await act.account('CASH', '100', daysAgo(40)), customer = await act.customer(), product = await act.product({ costPrice: '2', lowStockThreshold: 7 });
  await act.opening(product.id, 10, daysAgo(30));
  const sale = await act.invoice(customer.id, [{ productId: product.id, quantity: 4, rate: '5' }], { date: daysAgo(20) });
  await act.receipt(sale.id, '20', cash.id, { date: daysAgo(10) });
  const at = async (from, to) => { const s = await act.summary(`?from=${daysAgo(from)}&to=${daysAgo(to)}`);
    return [s.financial.sales, s.positions.receivable, s.positions.cash, s.stock.quantity, s.lowStock.length, s.positions.invoiceCount].map(n); };
  assert.deepEqual(await at(35, 25), [0, 0, 100, 10, 0, 0], 'before the sale');
  assert.deepEqual(await at(25, 15), [20, 20, 100, 6, 1, 1], 'sold, not yet paid');
  assert.deepEqual(await at(12, 5), [0, 0, 120, 6, 1, 0], 'paid; the sale is outside this period');
  assert.deepEqual(await at(35, 0), [20, 0, 120, 6, 1, 0]);
}));

test('FIN-08 and FIN-09: a wrong opening balance can be corrected, and reversals keep their own place in time', () => withLive(async live => {
  const call = live.as(await live.signIn(await live.user())), act = actions(call);
  const customer = await act.customer(), cash = await act.account(), product = await act.product();
  const wrong = await act.transaction('CUSTOMER_OPENING', { customerId: customer.id, amount: '500' });
  await act.transaction('CUSTOMER_OPENING', { customerId: customer.id, amount: '50' }, 409);
  await act.reverse(wrong.id);
  const right = await act.transaction('CUSTOMER_OPENING', { customerId: customer.id, amount: '50' });
  await act.transaction('CUSTOMER_OPENING', { customerId: customer.id, amount: '50' }, 409);
  await act.reverse(wrong.id, {}, 409);
  await act.opening(product.id, 5);
  const sale = await act.invoice(customer.id, [{ productId: product.id, quantity: 1, rate: '100' }]);
  const first = await act.receipt(sale.id, '30', cash.id);
  await act.receipt(sale.id, '20', cash.id);
  await act.post(`/sales/receipts/${first.id}/reverse`, { requestId: randomUUID(), date: today, notes: 'Bounced' });
  const ledger = await call('/erp/ledgers/customers/' + customer.id);
  assert.deepEqual(ledger.data.map(row => [row.kind, n(row.amount), n(row.balance)]), [
    ['CUSTOMER_OPENING', 500, 500], ['CUSTOMER_OPENING', -500, 0], ['CUSTOMER_OPENING', 50, 50], ['INVOICE', 100, 150],
    ['CUSTOMER_RECEIPT', -30, 120], ['CUSTOMER_RECEIPT', -20, 100], ['RECEIPT_REVERSAL', 30, 130]]);
  assert.ok(right);
}));

test('MOB-01: every posting survives a lost reply, a concurrent retry and a changed body', () => withLive(async live => {
  const owner = await live.user(), headers = await live.signIn(owner, 'native'), call = live.as(headers), act = actions(call);
  const stranger = live.as(await live.signIn(await live.user(), 'native'));
  const cash = await act.account('CASH', '100000'), bank = await act.account('BANK', '100000');
  const customer = await act.customer(), supplier = await act.supplier(), category = await act.category();
  const product = await act.product({ variant: 'PURE' }), fresh = await act.product();
  await act.opening(product.id, 1000);
  const line = [{ productId: product.id, quantity: 1, rate: '100' }], base = { date: today };
  const draft = () => act.invoice(customer.id, line, { draft: true }), sale = () => act.invoice(customer.id, line);
  const dana = await act.material(), scrap = await act.material('SCRAP'), own = await act.material('RECYCLED_DANA_INTERNAL'), unopened = await act.material('COLOUR');
  await act.materialOpening(scrap.id, '100');
  const goods = [{ materialId: dana.id, quantity: '10', rate: '10' }];
  const bill = extra => act.transaction('PURCHASE', { supplierId: supplier.id, lines: goods, ...extra });
  const paid = await sale(), receipt = await act.receipt(paid.id, '10', cash.id), openBill = await bill();
  const erp = (kind, body) => ['/erp/transactions', { ...base, kind, ...body }];
  const undo = { ...base, notes: 'Undo' };
  const cases = [
    ['/erp/registers/accounts', { name: 'Lost', kind: 'CASH', openingBalance: '5', openingDate: today }],
    ['/finished-stock/opening', { ...base, productId: fresh.id, quantity: 3 }],
    ['/sales/invoices', { ...base, customerId: customer.id, lines: line, received: '40', accountId: cash.id }],
    [`/sales/invoices/${(await draft()).id}/issue`, { paid: '100', accountId: cash.id }],
    [`/sales/invoices/${(await sale()).id}/cancel`, undo],
    ['/sales/receipts', { ...base, invoiceId: paid.id, amount: '5', accountId: cash.id }],
    [`/sales/receipts/${receipt.id}/reverse`, undo],
    erp('PURCHASE', { supplierId: supplier.id, lines: goods, paid: '30', accountId: cash.id }),
    [`/erp/transactions/${(await bill({ draft: true })).id}/receive`, { paid: '20', accountId: cash.id }],
    erp('SUPPLIER_PAYMENT', { supplierId: supplier.id, billId: openBill.id, amount: '7', accountId: cash.id }),
    erp('CUSTOMER_PAYMENT', { customerId: customer.id, amount: '8', accountId: cash.id }),
    erp('CUSTOMER_OPENING', { customerId: customer.id, amount: '9' }),
    erp('SUPPLIER_OPENING', { supplierId: supplier.id, amount: '9' }),
    erp('EXPENSE', { categoryId: category.id, amount: '11', accountId: cash.id, notes: 'Lost' }),
    erp('TRANSFER', { amount: '12', accountId: cash.id, destinationId: bank.id }),
    erp('CONTRIBUTION', { amount: '13', accountId: cash.id }), erp('WITHDRAWAL', { amount: '14', accountId: cash.id }),
    ['/materials', { name: 'Lost', classification: 'SCRAP', unit: 'KG', notes: 'x' }], ['/materials/opening', { ...base, materialId: unopened.id, quantity: '3', notes: 'x' }],
    erp('RECYCLING', { scrapId: scrap.id, scrapQuantity: '3', danaId: own.id, danaQuantity: '2.5', notes: 'x' }), erp('MATERIAL_ADJUSTMENT', { materialId: scrap.id, quantity: '-1.5', notes: 'x' }),
    erp('MATERIAL_DAMAGE', { materialId: scrap.id, quantity: '1', notes: 'x' }), erp('MATERIAL_COUNT', { materialId: scrap.id, countedQuantity: '50', notes: 'x' }),
    erp('PRODUCTION', { productId: product.id, quantity: 2, materials: [{ materialId: dana.id, quantity: '1' }] }), erp('ADJUSTMENT', { productId: product.id, quantity: -1, notes: 'Count' }),
    erp('DAMAGE', { productId: product.id, quantity: 1, notes: 'Broken' }),
    [`/erp/transactions/${(await bill()).id}/reverse`, undo],
  ];
  const picture = async () => JSON.stringify(await live.db.$queryRaw`SELECT
    (SELECT count(*)::int FROM erp_requests) r, (SELECT count(*)::int FROM sale_invoices) i, (SELECT count(*)::int FROM sale_receipts) p,
    (SELECT count(*)::int FROM business_transactions) t, (SELECT count(*)::int FROM stock_movements) m, (SELECT count(*)::int FROM payment_accounts) a,
    (SELECT count(*)::int FROM materials) mt, (SELECT count(*)::int FROM material_movements) mm, (SELECT sum(quantity)::text FROM materials) mq,
    (SELECT sum(quantity)::text FROM finished_stock) q, (SELECT sum(amount)::text FROM account_entries) c, (SELECT sum(amount)::text FROM party_entries) l`);
  for (const [path, body] of cases) {
    const requestId = randomUUID(), full = { requestId, ...body };
    const label = path + ' ' + (body.kind ?? '');
    assert.equal((await call('/erp/requests/' + requestId)).data.committed, false);
    // Two copies at once, as when a retry overtakes a slow first attempt; the
    // replies are then thrown away, as if the connection had dropped.
    const both = await Promise.all([0, 1].map(() => live.send(path, { method: 'POST', headers, body: full })));
    assert.deepEqual(both.map(r => r.status), [201, 201], label + (await both[0].text()));
    const after = await picture();
    const retry = await call(path, { method: 'POST', body: full });
    const { data: found } = await call('/erp/requests/' + requestId);
    assert.equal(found.committed, true); assert.equal(found.resultId, retry.data.id, label);
    await call(path, { method: 'POST', status: 409, body: 'notes' in body ? { ...full, notes: 'Edited' } : 'amount' in body ? { ...full, amount: '1' }
      : 'quantity' in body ? { ...full, quantity: 9 } : 'paid' in body ? { ...full, paid: '1' } : 'lines' in body ? { ...full, charges: '1' } : { ...full, openingBalance: '6' } });
    assert.equal(await picture(), after, 'retries and edits must change nothing: ' + label);
    assert.equal((await stranger('/erp/requests/' + requestId)).data.committed, false, 'only the submitter may look it up');
  }
  assert.ok(native);
}));

test('API-03 and API-04: search, status filters and one authoritative state on lists and details', () => withLive(async live => {
  const call = live.as(await live.signIn(await live.user())), act = actions(call);
  const cash = await act.account('CASH', '1000'), customer = await act.customer(), supplier = await act.supplier(), product = await act.product();
  await act.opening(product.id, 100);
  const line = [{ productId: product.id, quantity: 1, rate: '100' }];
  const made = { DRAFT: await act.invoice(customer.id, line, { draft: true }), UNPAID: await act.invoice(customer.id, line, { notes: '100%_literal' }) };
  made.CANCELLED = await act.cancel((await act.invoice(customer.id, line, { draft: true })).id);
  made.PARTIALLY_PAID = await act.invoice(customer.id, line, { received: '40', accountId: cash.id });
  made.PAID = await act.invoice(customer.id, line, { received: '100', accountId: cash.id });
  made.REVERSED = await act.invoice(customer.id, line);
  made.REVERSAL = await act.cancel(made.REVERSED.id);
  const expected = { DRAFT: ['0.00', false, true], CANCELLED: ['0.00', false, false], UNPAID: ['100.00', true, true], PARTIALLY_PAID: ['60.00', true, false],
    PAID: ['0.00', false, false], REVERSED: ['0.00', false, false], REVERSAL: ['0.00', false, false] };
  const find = (path, query) => call(path + '?' + new URLSearchParams(query)).then(r => r.data);
  for (const [status, facts] of Object.entries(expected)) {
    const list = await find('/sales/invoices', { status });
    assert.deepEqual(list.map(row => row.id), [made[status].id], status);
    for (const row of [list[0], (await call('/sales/invoices/' + made[status].id)).data]) {
      assert.deepEqual([row.effectiveStatus, row.outstanding, row.acceptsPayment, row.reversible], [status, ...facts]);
    }
  }
  const ids = rows => rows.map(row => row.id).sort();
  assert.deepEqual(ids(await find('/sales/invoices', { status: 'OPEN' })), ids([made.UNPAID, made.PARTIALLY_PAID]));
  assert.deepEqual(ids(await find('/sales/invoices', { search: 'inv-' + made.PAID.number })), [made.PAID.id]);
  assert.equal((await find('/sales/invoices', { search: customer.name.slice(2, 12).toUpperCase() })).length, 7);
  assert.deepEqual(ids(await find('/sales/invoices', { search: '%_' })), [made.UNPAID.id], 'wildcards are literal');
  assert.deepEqual(await find('/sales/invoices', { search: 'nothing like this' }), []);
  assert.deepEqual(ids(await find('/sales/invoices', { search: customer.name, status: 'OPEN', customerId: randomUUID() })), []);
  await call('/sales/invoices?status=BOGUS', { status: 400 });

  const receipts = await find('/sales/receipts', { status: 'ACTIVE' });
  assert.equal(receipts.length, 2);
  assert.deepEqual(ids(await find('/sales/receipts', { search: 'REC-' + receipts[0].number, invoiceId: receipts[0].invoiceId })), [receipts[0].id]);
  assert.deepEqual(await find('/sales/receipts', { status: 'REVERSED' }), []);

  const goods = [{ materialId: (await act.material()).id, quantity: '1', rate: '100' }];
  const bill = await act.transaction('PURCHASE', { supplierId: supplier.id, lines: goods });
  const settled = await act.transaction('PURCHASE', { supplierId: supplier.id, lines: goods, paid: '100', accountId: cash.id });
  const undone = await act.transaction('PURCHASE', { supplierId: supplier.id, lines: goods });
  const reversal = await act.reverse(undone.id);
  const bills = async status => ids(await find('/erp/transactions', { kind: 'PURCHASE', status }));
  assert.deepEqual([await bills('OPEN'), await bills('PAID'), await bills('REVERSED'), await bills('REVERSAL')], [[bill.id], [settled.id], [undone.id], [reversal.id]]);
  assert.deepEqual([reversal.effectiveStatus, reversal.outstanding, reversal.acceptsPayment, reversal.reversible], ['REVERSAL', '0.00', false, false]);
  assert.deepEqual(ids(await find('/erp/transactions', { search: 'BILL-' + bill.number })), [bill.id]);
  await act.transaction('SUPPLIER_PAYMENT', { supplierId: supplier.id, billId: undone.id, amount: '1', accountId: cash.id }, 409);
  await act.transaction('SUPPLIER_PAYMENT', { supplierId: supplier.id, billId: reversal.id, amount: '1', accountId: cash.id }, 409);

  // Pages neither repeat nor drop rows, and past the end is empty, not an error.
  const walked = [];
  for (let page = 1; page <= 4; page++) walked.push(...await find('/sales/invoices', { page, pageSize: 2, sort: 'amount' }));
  assert.equal(new Set(ids(walked)).size, 7);
  assert.deepEqual(await find('/sales/invoices', { page: 99 }), []);
  assert.equal((await call(`/finished-stock/${product.id}/movements?to=${daysAgo(1)}`)).meta.total, 1);
}));

test('DB-03: the database itself refuses impossible rows', () => withLive(async live => {
  const call = live.as(await live.signIn(await live.user())), act = actions(call);
  const cash = await act.account('CASH', '100'), customer = await act.customer(), product = await act.product();
  await act.opening(product.id, 5);
  const sale = await act.invoice(customer.id, [{ productId: product.id, quantity: 1, rate: '10' }], { received: '10', accountId: cash.id });
  const reversed = await act.invoice(customer.id, [{ productId: product.id, quantity: 1, rate: '10' }]), reversal = await act.cancel(reversed.id);
  const actor = randomUUID(), refuse = (sql, why) => assert.rejects(live.db.$executeRawUnsafe(sql), error => /constraint|violates/.test(error.message), why);
  const insert = (columns, values) => `INSERT INTO business_transactions (id,date,actor_id,${columns}) VALUES ('${randomUUID()}','${today}','${actor}',${values})`;
  await refuse(insert('kind,amount', `'EXPENSE',5`), 'expense without account or category');
  await refuse(insert('kind,amount,incoming_id,state', `'CONTRIBUTION',5,'${cash.id}','DRAFT'`), 'draft of a non-draftable kind');
  await refuse(insert('kind,amount,incoming_id', `'PRODUCTION',5,'${cash.id}'`), 'production that moves money');
  await refuse(`UPDATE sale_invoices SET received = 5 WHERE id = '${reversal.id}'`, 'money on a reversal');
  await refuse(`UPDATE sale_invoices SET reverses_id = id WHERE id = '${sale.id}'`, 'self reversal');
  await refuse(`UPDATE sale_receipts SET reversed_on = date WHERE invoice_id = '${sale.id}'`, 'reversal without an actor');
  await refuse(`DELETE FROM sale_invoices WHERE id = '${sale.id}'`, 'history with dependants');
}));
