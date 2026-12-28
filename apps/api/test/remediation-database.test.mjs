// Regression tests for defects the engineering audit reproduced at runtime.
import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { actions, browser, daysAgo, native, today, withLive } from './live-harness.mjs';

test('SEC-01: a browser cookie cannot skip origin and CSRF checks, and credentials never mix', () => withLive(async live => {
  const owner = await live.user();
  const web = await live.signIn(owner), app = await live.signIn(owner, 'native');
  const cookie = { Cookie: web.Cookie }, bearer = { Authorization: app.Authorization };
  const write = headers => live.send('/customers', { method: 'POST', headers, body: { name: 'Write ' + randomUUID().slice(0, 6) } }).then(r => r.status);
  const read = headers => live.send('/auth/me', { headers }).then(r => r.status);

  assert.equal(await write(web), 201, 'a valid browser write');
  assert.equal(await write(app), 201, 'a native bearer write');
  assert.equal(await write({ ...cookie, 'X-BP-Request': '1' }), 403, 'missing Origin');
  assert.equal(await write({ ...cookie, Origin: browser.Origin }), 403, 'missing CSRF header');
  assert.equal(await write({ ...cookie, ...native }), 403, 'cookie marked as native');
  assert.equal(await write({ ...cookie, ...browser, Origin: 'https://example.invalid' }), 403, 'untrusted origin');
  assert.equal(await write({ ...web, ...bearer }), 400, 'mixed credentials on a write');
  assert.equal(await read({ ...cookie, ...bearer }), 400, 'mixed credentials on a read');

  // Each credential is bound to the kind of session it was issued for.
  const swapped = { Authorization: 'Bearer ' + web.Cookie.split('=')[1] };
  assert.equal(await read({ ...swapped, ...native }), 401, 'a browser token presented as a bearer');
  assert.equal(await read({ Cookie: 'bp_dev_session=' + app.Authorization.slice(7) }), 401, 'a native token presented as a cookie');
  assert.equal(await read({ ...native, Authorization: 'Bearer ' + 'x'.repeat(43) }), 401, 'an unknown bearer');

  const preflight = await live.send('/customers', { method: 'OPTIONS', headers: { Origin: 'https://example.invalid',
    'Access-Control-Request-Method': 'POST', 'Access-Control-Request-Headers': 'x-bp-client' } });
  assert.equal(preflight.headers.get('access-control-allow-origin'), null);
  await live.db.authSession.deleteMany({});
  assert.equal(await write(web), 401, 'a revoked browser session');
  assert.equal(await write(app), 401, 'a revoked native session');
}));

test('FIN-01: reversed invoices and reversal documents never accept money or a second reversal', () => withLive(async live => {
  const call = live.as(await live.signIn(await live.user())), act = actions(call);
  const cash = await act.account(), customer = await act.customer(), product = await act.product({ costPrice: '1' });
  await act.opening(product.id, 10);
  const sale = await act.invoice(customer.id, [{ productId: product.id, quantity: 2, rate: '50' }]);
  const draft = await act.invoice(customer.id, [{ productId: product.id, quantity: 1, rate: '50' }], { draft: true });
  await act.receipt(draft.id, '10', cash.id, {}, 409);
  const cancellation = { requestId: randomUUID() };
  const reversal = await act.cancel(sale.id, cancellation);
  const picture = async () => ({
    cash: (await call('/erp/ledgers/accounts/' + cash.id)).balance, ledger: (await call('/erp/ledgers/customers/' + customer.id)).data,
    stock: (await live.db.finishedStock.findUnique({ where: { productId: product.id } })).quantity,
    receipts: await live.db.saleReceipt.count(), invoices: (await call('/sales/invoices')).data.map(row => [row.id, row.received]),
  });
  const before = await picture();
  assert.equal(before.stock, 10);
  await act.receipt(sale.id, '20', cash.id, {}, 409);
  await act.receipt(reversal.id, '20', cash.id, {}, 409);
  await act.cancel(reversal.id, {}, 409);
  assert.deepEqual(await picture(), before, 'a refused request must leave no trace');
  assert.equal((await act.cancel(sale.id, cancellation)).id, reversal.id, 'retrying the same cancellation is idempotent');
  assert.deepEqual(await picture(), before);

  const paid = await act.invoice(customer.id, [{ productId: product.id, quantity: 1, rate: '50' }]);
  await act.receipt(paid.id, '30', cash.id);
  await act.receipt(paid.id, '30', cash.id, {}, 409);
  await act.receipt(paid.id, '20', cash.id);
  await act.receipt(paid.id, '0.01', cash.id, {}, 409);
  assert.equal(Number((await call('/erp/ledgers/accounts/' + cash.id)).balance), 50);
}));

test('FIN-02: open invoice and bill counts follow the effective document state as of the report date', () => withLive(async live => {
  const call = live.as(await live.signIn(await live.user())), act = actions(call);
  const cash = await act.account('CASH', '1000'), customer = await act.customer(), supplier = await act.supplier(), product = await act.product({ costPrice: '1' });
  await act.opening(product.id, 100);
  const count = async (query = '') => { const { positions } = await act.summary(query); return [positions.invoiceCount, positions.billCount]; };
  const line = [{ productId: product.id, quantity: 1, rate: '100' }];
  await act.invoice(customer.id, line, { draft: true });
  const cancelled = await act.invoice(customer.id, line, { draft: true });
  await act.cancel(cancelled.id);
  assert.deepEqual(await count(), [0, 0], 'drafts are not open');
  const sale = await act.invoice(customer.id, line, { date: daysAgo(5) });
  const bill = await act.transaction('PURCHASE', { supplierId: supplier.id, date: daysAgo(5), lines: [{ materialId: (await act.material()).id, quantity: '1', rate: '40' }] });
  assert.deepEqual(await count(), [1, 1]);
  const partial = await act.receipt(sale.id, '40', cash.id, { date: daysAgo(4) });
  assert.deepEqual(await count(), [1, 1], 'a part-paid invoice is still open');
  await act.receipt(sale.id, '60', cash.id, { date: daysAgo(3) });
  assert.deepEqual(await count(), [0, 1], 'a paid invoice is closed');
  assert.deepEqual(await count('?to=' + daysAgo(4)), [1, 1], 'but was open the day before it was paid');
  const second = await act.invoice(customer.id, [{ ...line[0], quantity: 2 }]);
  await act.cancel(second.id);
  await act.reverse(bill.id);
  assert.deepEqual(await count(), [0, 0], 'neither the reversed original nor its reversal is open');
  assert.deepEqual(await count('?to=' + daysAgo(1)), [0, 1], 'the bill was open until it was reversed');
  assert.ok(partial);
}));

test('FIN-03: product sales report gross lines and a net allocation that totals the invoices exactly', () => withLive(async live => {
  const call = live.as(await live.signIn(await live.user())), act = actions(call);
  const customer = await act.customer(), products = [];
  for (let i = 0; i < 3; i++) { const product = await act.product({ costPrice: '1' }); await act.opening(product.id, 50); products.push(product); }
  const rows = async () => (await call('/erp/reports/breakdown?group=product-sales')).data;
  const cents = value => Math.round(Number(value) * 100);
  const total = (list, field) => list.reduce((sum, row) => sum + cents(row[field]), 0);
  // 100.00 over three equal lines, less 10.00: 30.00 each cannot split evenly after the 0.01 charge.
  const sale = await act.invoice(customer.id, products.map(p => ({ productId: p.id, quantity: 1, rate: '33.33' })), { discount: '10', charges: '0.02' });
  let list = await rows();
  assert.equal(total(list, 'amount'), 9999, 'gross line sales');
  assert.equal(total(list, 'net'), cents(sale.total), 'net allocations sum to the invoice');
  assert.equal(cents((await act.summary()).financial.sales), total(list, 'net'), 'and to the summary');
  await act.cancel(sale.id);
  list = await rows();
  assert.ok(list.every(row => Number(row.amount) === 0 && Number(row.net) === 0), 'a reversal cancels each line’s own share');
}));

test('API-01: customer prices can be listed after being set', () => withLive(async live => {
  const call = live.as(await live.signIn(await live.user())), act = actions(call);
  const customer = await act.customer(), products = [await act.product(), await act.product()];
  for (const product of products) await call('/sales/prices', { method: 'PUT', body: { customerId: customer.id, productId: product.id, rate: '12.50', expectedRevision: 0 } });
  const list = await call('/sales/prices/' + customer.id + '?pageSize=1');
  assert.equal(list.meta.total, 2);
  assert.equal(list.data.length, 1);
  assert.deepEqual(Object.keys(list.data[0].product).sort(), ['id', 'isActive', 'name', 'size', 'variant']);
  await call('/sales/prices', { method: 'PUT', status: 409, body: { customerId: customer.id, productId: products[0].id, rate: '13', expectedRevision: 0 } });
  await call('/sales/prices', { method: 'PUT', body: { customerId: customer.id, productId: products[0].id, rate: '13', expectedRevision: 1 } });
  assert.equal(Number((await call(`/sales/prices/${customer.id}/${products[0].id}`)).data.rate), 13);
  assert.equal((await call(`/sales/prices/${randomUUID()}/${products[0].id}`)).data, null);
  assert.equal((await call('/sales/prices/' + randomUUID())).meta.total, 0);
  assert.ok(today);
}));
