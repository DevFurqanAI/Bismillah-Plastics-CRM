// Written to break the 1.2 work rather than to confirm it. Money is checked
// against a separate model in whole paisa, not against the application.
import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { actions, browser, daysAgo, native, releasedApp, today, withLive } from './live-harness.mjs';

const n = value => value === null ? null : Number(value);
const paisa = value => { const [whole, part = ''] = String(value).split('.'); return BigInt(whole) * 100n + BigInt((part + '00').slice(0, 2)); };
const text = value => `${value / 100n}.${String(value % 100n).padStart(2, '0')}`;
const key = extra => ({ requestId: randomUUID(), ...extra });

test('damage without a cost is completed by an audited correction, not by reversing it', () => withLive(async live => {
  const owner = await live.user('SUPER_ADMIN'), call = live.as(await live.signIn(owner, 'native')), act = actions(call);
  const correct = (id, body, status) => call(`/erp/transactions/${id}/cost-corrections`, { method: 'POST', body: key(body), status });
  const p = await act.product(), customer = await act.customer(), then = daysAgo(20);
  await act.opening(p.id, 50, daysAgo(30));
  const damage = await act.transaction('DAMAGE', { productId: p.id, quantity: 4, notes: 'Fell', date: then });
  const day = async date => (await act.summary(`?from=${date}&to=${date}`)).financial;
  assert.deepEqual([(await day(then)).inventoryLoss, (await day(then)).net, (await day(then)).uncostedLosses], [null, null, 1]);

  // Giving the product a cost today must not price what happened then.
  const { name, revision } = (await call('/products/' + p.id)).data;
  await call('/products/' + p.id, { method: 'PATCH', body: { name, revision, costPrice: '99' } });
  assert.equal((await day(then)).inventoryLoss, null);

  const lost = key({ unitCost: '12.50', notes: 'From the June purchase bill' });
  const send = () => live.send(`/erp/transactions/${damage.id}/cost-corrections`, { method: 'POST', headers, body: lost });
  const headers = await live.signIn(owner, 'native');
  assert.deepEqual((await Promise.all([send(), send(), send()])).map(r => r.status), [201, 201, 201]);
  const { data: fixed } = await call('/erp/transactions/' + damage.id);
  assert.equal(fixed.lines[0].unitCost, null, 'what was recorded at the time is untouched');
  assert.deepEqual(fixed.lines[0].costCorrections.map(c => [c.previousCost, n(c.correctedCost), c.reason, c.date.slice(0, 10), c.actorId]),
    [[null, 12.5, 'From the June purchase bill', today, owner.id]]);
  assert.deepEqual([(await day(then)).inventoryLoss, (await day(then)).net, (await day(then)).uncostedLosses].map(n), [50, -50, 0]); // 4 x 12.50
  assert.equal(n((await day(today)).inventoryLoss), 0, 'the loss belongs to the day of the damage');

  await correct(damage.id, { unitCost: '12.05', notes: 'Digits were swapped' });
  assert.equal(n((await day(then)).inventoryLoss), 48.2); // 4 x 12.05
  assert.deepEqual((await call('/erp/transactions/' + damage.id)).data.lines[0].costCorrections.map(c => [n(c.previousCost), n(c.correctedCost)]), [[null, 12.5], [12.5, 12.05]]);
  const audit = (await call('/erp/audit')).data.filter(row => row.action === 'DAMAGE_COST_CORRECTION');
  assert.equal(audit.length, 2);
  assert.equal((await call('/finished-stock?search=' + p.name)).data[0].stock.quantity, 46);

  const refused = async (id, body, code, status = 409) => assert.equal((await correct(id, body, status)).error.code, code);
  await refused(damage.id, { unitCost: '12.05', notes: 'x' }, 'SAME_COST');
  for (const body of [{ unitCost: '0', notes: 'x' }, { unitCost: '-1', notes: 'x' }, { unitCost: '1.005', notes: 'x' }, { unitCost: '1', notes: '  ' }, { unitCost: '1' }]) await refused(damage.id, body, 'VALIDATION_ERROR', 400);
  const costed = await act.transaction('DAMAGE', { productId: p.id, quantity: 1, notes: 'Costed at 99' });
  await refused(costed.id, { unitCost: '1', notes: 'x' }, 'COST_RECORDED');
  await refused((await act.transaction('ADJUSTMENT', { productId: p.id, quantity: 1, notes: 'x' })).id, { unitCost: '1', notes: 'x' }, 'INVALID_CORRECTION');

  // Reversing takes back the corrected loss, in the period of the reversal.
  const reversal = await act.reverse(damage.id);
  assert.equal(n((await day(then)).inventoryLoss), 48.2);
  assert.equal(n((await day(today)).inventoryLoss), 99 - 48.2);
  await refused(reversal.id, { unitCost: '1', notes: 'x' }, 'INVALID_CORRECTION');
  await assert.rejects(live.db.$executeRaw`INSERT INTO cost_corrections (id,line_id,corrected_cost,reason,date,actor_id) VALUES (gen_random_uuid(),${damage.lines[0].id}::uuid,0,'x',now(),gen_random_uuid())`);
  assert.ok(customer);
}));

test('released clients work until they would misstate the books, then are told to update', () => withLive(async live => {
  const owner = await live.user('SUPER_ADMIN'), current = await live.signIn(owner, 'native');
  const old = { ...releasedApp, Authorization: current.Authorization }, act = actions(live.as(current));
  const paths = ['/erp/reports/summary', '/sales/invoices', '/customers', '/erp/transactions?kind=EXPENSE'];
  const seen = async headers => Promise.all(paths.map(async path => (await live.send(path, { headers })).status));
  const cash = await act.account('CASH', '1000'), customer = await act.customer(), p = await act.product({ costPrice: '10' });
  await act.opening(p.id, 10);
  const sale = await act.invoice(customer.id, [{ productId: p.id, quantity: 4, rate: '25' }]);
  const oldAct = actions(live.as(old));
  await oldAct.receipt(sale.id, '10', cash.id);
  const payment = await oldAct.transaction('CUSTOMER_PAYMENT', { customerId: customer.id, amount: '50', accountId: cash.id });
  assert.deepEqual(await seen(old), [200, 200, 200, 200]);

  await act.post('/erp/allocations', key({ sourceId: payment.id, items: [{ invoiceId: sale.id, amount: '50' }] }));
  // That app would now show 90 outstanding where 40 is.
  assert.deepEqual(await seen(old), [426, 426, 426, 426]);
  const body = await (await live.send('/erp/reports/summary', { headers: old })).json();
  assert.equal(body.error.code, 'APP_UPDATE_REQUIRED');
  assert.match(body.error.message, /latest app/);
  assert.equal((await live.send('/erp/transactions', { method: 'POST', headers: old, body: key({ kind: 'CONTRIBUTION', date: today, amount: '1', accountId: cash.id }) })).status, 426);
  assert.equal(await live.db.businessTransaction.count({ where: { kind: 'CONTRIBUTION' } }), 0);
  // Sign-in, account security and ending a session keep working.
  for (const path of ['/auth/me', '/access/me', '/auth/sessions']) assert.equal((await live.send(path, { headers: old })).status, 200, path);
  assert.deepEqual(await seen(current), [200, 200, 200, 200]);
  // A browser tab opened before the upgrade is in the same position.
  const { 'X-BP-Features': _features, ...staleTab } = await live.signIn(owner, 'web');
  assert.deepEqual(await seen(staleTab), [426, 426, 426, 426]);
  assert.deepEqual(await seen(await live.signIn(owner, 'web')), [200, 200, 200, 200]);
}));

test('every operation turns strangers away and answers nonsense without failing', () => withLive(async live => {
  const document = JSON.parse(readFileSync(new URL('../../../openapi-v1.json', import.meta.url), 'utf8'));
  const headers = await live.signIn(await live.user('SUPER_ADMIN'), 'native'), web = await live.signIn(await live.user('SUPER_ADMIN'), 'web');
  const open = [], broken = [];
  const operations = Object.entries(document.paths).flatMap(([path, methods]) => Object.keys(methods).map(method => ({ path: path.replace('/api/v1', ''), method: method.toUpperCase() })));
  assert.ok(operations.length >= 80);
  const fetchRaw = (path, method, extra, body) => fetch(live.base + path, { method, headers: { ...extra, ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) }, body });
  const nasty = ['{', 'null', '[]', '"x"', '{}', '{"__proto__":{"x":1}}', JSON.stringify({ requestId: 'x', amount: 1e400, date: '2026-02-30', lines: 'x' }),
    JSON.stringify({ requestId: randomUUID(), kind: 'EXPENSE', date: '9999-99-99', amount: '1e5', notes: '\u0000' }), JSON.stringify({ name: 'x'.repeat(5000), costPrice: 'NaN', revision: -1 })];
  for (const { path, method } of operations) {
    const id = path.replace('{scope}', 'customers').replace(/\{[^}]+\}/g, randomUUID());
    const stranger = await fetchRaw(id, method, native, method === 'GET' ? undefined : '{}');
    if (![401, 403].includes(stranger.status)) open.push(`${method} ${path} ${stranger.status}`);
    // Ending sessions would sign this test out, and is covered elsewhere.
    if (path.startsWith('/auth')) continue;
    if (method === 'GET') {
      const bad = path.replace('{scope}', 'employees').replace(/\{[^}]+\}/g, "1'%20OR%201=1");
      for (const query of ['?page=0', '?pageSize=100000', '?page=99999999999999999999', '?search=%00', '?from=2026-13-01', '?surprise=1', "?sort=id;drop%20table%20products"])
        for (const target of [id + query, bad]) { const { status } = await fetchRaw(target, method, headers); if (status >= 500) broken.push(`${method} ${target} ${status}`); }
    } else for (const body of nasty) {
      const { status } = await fetchRaw(id, method, headers, body);
      if (status >= 500 || status < 300 && !path.includes('reset')) broken.push(`${method} ${path} ${body.slice(0, 40)} ${status}`);
    }
    if (method !== 'GET') {
      const { Origin: _origin, ...noOrigin } = web;
      for (const forged of [noOrigin, { ...web, Origin: 'https://evil.example' }, { ...web, 'X-BP-Request': '' }]) {
        const { status } = await fetchRaw(id, method, forged, '{}');
        if (status !== 403) broken.push(`CSRF ${method} ${path} ${status}`);
      }
    }
  }
  assert.deepEqual(open.map(line => line.split(' ').slice(0, 2).join(' ')).sort(), // The three after sign-in need a challenge from a correct password.
    ['GET /health', 'GET /health/ready', 'POST /auth/login', 'POST /auth/logout', 'POST /auth/mfa/cancel', 'POST /auth/mfa/recover', 'POST /auth/mfa/verify']);
  assert.deepEqual(broken, []);
}));

test('awkward prices, discounts and return splits never create or lose a paisa', () => withLive(async live => {
  const call = live.as(await live.signIn(await live.user(), 'native')), act = actions(call), customer = await act.customer();
  const cash = await act.account('CASH', '1000000');
  // Repeatable: a failure can be run again with the same numbers.
  let state = 20261227; const random = max => { state = (state * 1103515245 + 12345) % 2147483648; return state % max; };
  const products = []; for (let i = 0; i < 4; i++) { const p = await act.product({ costPrice: text(BigInt(1 + random(9999))) }); await act.opening(p.id, 5000); products.push(p); }
  let owed = 0n, credit = 0n;
  for (let round = 0; round < 14; round++) {
    const lines = products.slice(0, 1 + random(4)).map(p => ({ productId: p.id, quantity: 1 + random(9), rate: text(BigInt(1 + random(99999))) }));
    const subtotal = lines.reduce((sum, l) => sum + paisa(l.rate) * BigInt(l.quantity), 0n);
    const discount = BigInt(random(Number(subtotal > 1000000n ? 1000000n : subtotal))), charges = BigInt(random(999)), total = subtotal - discount + charges;
    if (total <= 0n) continue;
    const received = round % 3 === 0 ? total : round % 3 === 1 ? total / 3n : 0n;
    const sale = await act.invoice(customer.id, lines, { discount: text(discount), charges: text(charges), ...(received ? { received: text(received), accountId: cash.id } : {}) });
    assert.equal(paisa(sale.total), total);
    owed += total - received;
    const left = new Map(sale.lines.map(l => [l.id, l.quantity])); let returned = 0n;
    while ([...left.values()].some(Boolean)) {
      const back = [...left].filter(([, q]) => q).map(([lineId, q]) => ({ lineId, quantity: Math.min(q, random(4)) })).filter(l => l.quantity);
      if (!back.length) continue;
      const { data: quote } = await call(`/sales/invoices/${sale.id}/return-quote`, { method: 'POST', body: { lines: back }, status: 200 });
      const made = await act.post(`/sales/invoices/${sale.id}/returns`, key({ date: today, notes: 'x', lines: back.map(l => ({ ...l, damagedQuantity: random(l.quantity + 1) })) }));
      assert.equal(paisa(made.amount), paisa(quote.amount), 'the quote is what is posted');
      assert.ok(paisa(made.amount) >= 0n);
      const applied = paisa(quote.appliedToBalance); assert.equal(applied + paisa(quote.excess), paisa(quote.amount));
      owed -= applied; credit += paisa(quote.excess); returned += paisa(made.amount);
      for (const l of back) left.set(l.lineId, left.get(l.lineId) - l.quantity);
    }
    assert.equal(returned, total, `round ${round}: everything returned is the whole invoice`);
    const items = await call('/erp/open-items/customers/' + customer.id);
    assert.deepEqual([paisa(items.owed), paisa(items.unallocated)], [owed, credit]);
  }
  // Splitting a credit into thirds cannot leave or invent anything.
  const pay = await act.transaction('CUSTOMER_PAYMENT', { customerId: customer.id, amount: '100.00', accountId: cash.id });
  const three = []; for (let i = 0; i < 3; i++) three.push(await act.invoice(customer.id, [{ productId: products[0].id, quantity: 1, rate: '33.34' }]));
  const some = (items, status) => call('/erp/allocations', { method: 'POST', body: key({ sourceId: pay.id, items }), status });
  assert.equal((await some(three.map(i => ({ invoiceId: i.id, amount: '33.34' })), 409)).error.code, 'ALLOCATION_EXCEEDS_CREDIT'); // 100.02
  assert.equal(paisa((await some([['33.33', 0], ['33.33', 1], ['33.34', 2]].map(([amount, i]) => ({ invoiceId: three[i].id, amount })))).data.available), 0n);
  const { financial } = await act.summary();
  assert.equal(paisa(financial.sales), 10002n, 'all that is left of the period is three invoices of 33.34');
  const [sums] = await live.db.$queryRaw`SELECT (SELECT coalesce(sum(quantity),0)::int FROM finished_stock) stock, (SELECT coalesce(sum(quantity),0)::int FROM stock_movements) moved, (SELECT coalesce(sum(l.damaged_quantity),0)::int FROM business_lines l) damaged`;
  assert.deepEqual([sums.stock, sums.moved], [20000 - 3 - sums.damaged, 20000 - 3 - sums.damaged]);
}));

test('races cannot oversell, over-return, over-refund, over-allocate or cross parties', () => withLive(async live => {
  const headers = await live.signIn(await live.user(), 'native'), call = live.as(headers), act = actions(call);
  const race = async (count, path, body) => (await Promise.all(Array.from({ length: count }, () => live.send(path, { method: 'POST', headers, body: key(body) })))).map(r => r.status).sort().join();
  const wins = (won, lost) => [...Array(won).fill(201), ...Array(lost).fill(409)].join();
  const cash = await act.account('CASH', '0'), p = await act.product({ costPrice: '5' }), a = await act.customer(), b = await act.customer(), s = await act.supplier(), z = await act.supplier();
  await act.opening(p.id, 10);
  assert.equal(await race(6, '/sales/invoices', { date: today, customerId: a.id, lines: [{ productId: p.id, quantity: 3, rate: '10' }] }), wins(3, 3)); // 10 in stock
  const [first, second] = (await call('/sales/invoices?direction=asc')).data;
  const line = (await call('/sales/invoices/' + first.id)).data.lines[0].id;
  const pay = await act.transaction('CUSTOMER_PAYMENT', { customerId: a.id, amount: '50', accountId: cash.id });
  assert.equal(await race(6, '/erp/allocations', { sourceId: pay.id, items: [{ invoiceId: first.id, amount: '10' }] }), wins(3, 3)); // owes 30
  assert.equal(await race(5, `/sales/invoices/${first.id}/returns`, { date: today, notes: 'x', lines: [{ lineId: line, quantity: 2 }] }), wins(1, 4)); // 3 sold
  // A payment and a return compete for what is left of the second invoice.
  const secondLine = (await call('/sales/invoices/' + second.id)).data.lines[0].id;
  await Promise.all([live.send('/erp/allocations', { method: 'POST', headers, body: key({ sourceId: pay.id, items: [{ invoiceId: second.id, amount: '20' }] }) }),
    live.send(`/sales/invoices/${second.id}/returns`, { method: 'POST', headers, body: key({ date: today, notes: 'x', lines: [{ lineId: secondLine, quantity: 2 }] }) })]);
  const { data: settled } = await call('/sales/invoices/' + second.id);
  assert.ok(n(settled.outstanding) >= 0 && n(settled.credited) <= 30, JSON.stringify([settled.outstanding, settled.credited]));
  const credit = (await call(`/erp/open-items/customers/${a.id}?side=credits`)).data.find(c => c.kind === 'SALE_RETURN');
  assert.equal(await race(4, '/erp/transactions', { kind: 'CUSTOMER_REFUND', date: today, sourceId: credit.id, amount: credit.remaining, accountId: cash.id }), wins(1, 3));

  const theirs = await act.invoice(b.id, [{ productId: p.id, quantity: 1, rate: '10' }]);
  const bill = await act.transaction('PURCHASE', { supplierId: s.id, lines: [{ materialId: (await act.material()).id, quantity: '4', rate: '10' }] });
  const paid = await act.transaction('SUPPLIER_PAYMENT', { supplierId: z.id, amount: '1', accountId: cash.id });
  const own = await act.transaction('CUSTOMER_PAYMENT', { customerId: a.id, amount: '5', accountId: cash.id });
  const before = await live.db.$queryRaw`SELECT count(*)::int entries, sum(amount)::text total FROM account_entries`;
  for (const [sourceId, items] of [[own.id, [{ invoiceId: theirs.id, amount: '1' }]], [own.id, [{ documentId: bill.id, amount: '1' }]], [paid.id, [{ documentId: bill.id, amount: '1' }]], [bill.id, [{ documentId: bill.id, amount: '1' }]]]) {
    assert.equal((await call('/erp/allocations', { method: 'POST', body: key({ sourceId, items }), status: 409 })).error.code, 'INVALID_ALLOCATION');
  }
  for (const amount of ['0', '-1', '1.001', 'abc', 1]) await call('/erp/allocations', { method: 'POST', body: key({ sourceId: own.id, items: [{ invoiceId: theirs.id, amount }] }), status: 400 });
  assert.equal(await race(5, `/erp/transactions/${bill.id}/returns`, { date: today, notes: 'x', lines: [{ lineId: bill.supplies[0].id, quantity: '3' }] }), wins(1, 4));
  // One of the four billed units is left to return. Allocation moved no money.
  assert.deepEqual(await live.db.$queryRaw`SELECT count(*)::int entries, sum(amount)::text total FROM account_entries`, before);
  await assert.rejects(live.db.$executeRaw`UPDATE sale_invoices SET credited = total + 1 WHERE id = ${theirs.id}::uuid`, /sale_invoice_settled/);
}));

test('issued documents stay as they were when everything they mention is edited', () => withLive(async live => {
  const call = live.as(await live.signIn(await live.user('SUPER_ADMIN'), 'native')), act = actions(call);
  const cash = await act.account('CASH', '1000');
  const customer = await act.post('/customers', { name: 'Old customer', address: 'Old street', city: 'Lahore', phone: '1' }), supplier = await act.post('/suppliers', { name: 'Old supplier', address: 'Old lane' });
  const p = await act.product({ name: 'Old can', sellingPrice: '100', costPrice: '60' }); await act.opening(p.id, 20);
  const sale = await act.invoice(customer.id, [{ productId: p.id, quantity: 4, rate: '90' }], { received: '100', accountId: cash.id });
  const dana = await act.material('PURE_DANA', { name: 'Old dana' });
  const bill = await act.transaction('PURCHASE', { supplierId: supplier.id, lines: [{ materialId: dana.id, quantity: '2', rate: '55' }] });
  const damage = await act.transaction('DAMAGE', { productId: p.id, quantity: 1, notes: 'x' });
  const read = async () => [await call('/sales/invoices/' + sale.id), await call('/erp/transactions/' + bill.id), await call('/erp/transactions/' + damage.id), await call('/sales/receipts'), (await act.summary()).financial];
  const before = await read();
  assert.equal(before[0].data.issuedAs.party.address, 'Old street');
  const edit = async (path, change) => { const { data } = await call(path); await call(path, { method: 'PATCH', body: { name: data.name, ...change, revision: data.revision } }); };
  await edit('/customers/' + customer.id, { name: 'New customer', address: 'New street' }); await edit('/suppliers/' + supplier.id, { name: 'New supplier', address: 'New lane' });
  await edit('/materials/' + dana.id, { name: 'New dana', classification: 'PURE_DANA', unit: 'KG' });
  await edit('/products/' + p.id, { name: 'New can', sellingPrice: '500', costPrice: '1' }); await edit('/erp/settings', { name: 'New business', address: 'New town' });
  assert.deepEqual(await read(), before);
  // A return made now still uses the old price and cost, under today's names.
  const back = await act.post(`/sales/invoices/${sale.id}/returns`, key({ date: today, notes: 'x', lines: [{ lineId: sale.lines[0].id, quantity: 1, damagedQuantity: 1 }] }));
  assert.deepEqual([back.amount, back.lines[0].unitCost, back.issuedAs.party.name].map(String), ['90', '60', 'New customer']);
  assert.ok(browser);
}));

test('a failed posting is logged so that it can be alerted on, without its contents', () => withLive(async live => {
  const headers = await live.signIn(await live.user(), 'native'), act = actions(live.as(headers)), cash = await act.account('CASH', '0');
  const lines = [], original = console.error; console.error = line => { lines.push(line); };
  try {
    await live.db.$executeRawUnsafe('ALTER TABLE business_transactions RENAME TO hidden');
    const response = await live.send('/erp/transactions', { method: 'POST', headers, body: key({ kind: 'CONTRIBUTION', date: today, amount: '7654.32', accountId: cash.id, notes: 'Private words' }) });
    assert.equal(response.status, 500);
  } finally { console.error = original; await live.db.$executeRawUnsafe('ALTER TABLE hidden RENAME TO business_transactions'); }
  const entry = JSON.parse(lines.find(line => line.includes('http.error')));
  assert.deepEqual([entry.status, entry.method, entry.route], [500, 'POST', '/api/v1/erp/transactions']);
  assert.match(entry.error, /Prisma/);
  assert.ok(!lines.join().match(/7654|Private words|Bearer|relation/), lines.join());
}));

test('a refund cannot be dated back to when its credit was still settling a document', () => withLive(async live => {
  const call = live.as(await live.signIn(await live.user(), 'native')), act = actions(call), cash = await act.account('CASH', '0'), customer = await act.customer(), p = await act.product();
  await act.opening(p.id, 5);
  const sale = await act.invoice(customer.id, [{ productId: p.id, quantity: 1, rate: '100' }], { date: daysAgo(10) });
  const pay = await act.transaction('CUSTOMER_PAYMENT', { customerId: customer.id, amount: '100', accountId: cash.id, date: daysAgo(10) });
  const { data: { allocations: [row] } } = await call('/erp/allocations', { method: 'POST', body: key({ sourceId: pay.id, items: [{ invoiceId: sale.id, amount: '100' }] }) });
  await act.post(`/erp/allocations/${row.id}/release`, key({ notes: 'x' }));
  // As if it had been allocated ten days ago and removed four days ago.
  await live.db.$executeRaw`UPDATE payment_allocations SET date = ${daysAgo(10)}::date, released_on = ${daysAgo(4)}::date`;
  const refund = (date, status) => call('/erp/transactions', { method: 'POST', status, body: key({ kind: 'CUSTOMER_REFUND', sourceId: pay.id, amount: '100', accountId: cash.id, date }) });
  assert.equal((await refund(daysAgo(6), 409)).error.code, 'INVALID_REFUND');
  await refund(daysAgo(4), 201);
  for (const days of [10, 6, 4, 0]) {
    const { positions } = await act.summary('?to=' + daysAgo(days));
    assert.ok(n(positions.customerUnallocated) >= 0, days + ' days ago: ' + positions.customerUnallocated);
    assert.equal(n(positions.receivable) - n(positions.customerCredits), n(positions.invoiceOutstanding) - n(positions.customerUnallocated));
  }
}));
