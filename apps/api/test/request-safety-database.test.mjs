// A request whose answer was lost must never lead to a second record: not when
// it is still being processed, not when it arrives late, not when it is retried.
import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { createServer } from 'node:http';
import { setTimeout as sleep } from 'node:timers/promises';
import { actions, today, withLive } from './live-harness.mjs';
import { flutterMissing, runPhone } from './phone.mjs';

const discard = (live, headers, id) => live.send('/erp/requests/discard', { method: 'POST', headers, body: { requestId: id } });
const code = async response => (await response.json()).error?.code;
/// Holds the posting lock, as a slow posting does, until released.
async function holdLock(live) {
  let release, locked;
  const held = new Promise(resolve => { release = resolve; }), ready = new Promise(resolve => { locked = resolve; });
  const done = live.db.$transaction(async tx => {
    await tx.$queryRaw`SELECT pg_advisory_xact_lock(80364001)::text`; locked(); await held;
  }, { timeout: 20000 });
  await ready;
  return async () => { release(); await done; };
}
async function waiting(live, count) {
  for (let i = 0; i < 200; i++) {
    const [{ n }] = await live.db.$queryRaw`SELECT count(*)::int n FROM pg_locks WHERE locktype = 'advisory' AND NOT granted`;
    if (n === count) return;
    await sleep(20);
  }
  assert.fail(`never saw ${count} waiting for the posting lock`);
}

test('discarding while the original is being processed waits for its result', () => withLive(async live => {
  const headers = await live.signIn(await live.user(), 'native'), call = live.as(headers), act = actions(call), cash = await act.account();
  const entry = () => ({ requestId: randomUUID(), kind: 'CONTRIBUTION', amount: '100', accountId: cash.id, date: today });
  const send = body => live.send('/erp/transactions', { method: 'POST', headers, body });

  // The original is ahead in the queue: the lookup sees nothing, the discard does.
  const first = entry(); let release = await holdLock(live);
  const original = send(first); await waiting(live, 1);
  assert.equal((await call('/erp/requests/' + first.requestId)).data.committed, false, 'a lookup is no proof');
  const giveUp = discard(live, headers, first.requestId); await waiting(live, 2);
  await release();
  assert.equal((await original).status, 201);
  const { data } = await (await giveUp).json();
  assert.equal(data.committed, true); assert.equal(data.resultId, (await live.db.businessTransaction.findFirstOrThrow()).id);

  // The discard is ahead: the original is refused, and entering it again is one posting.
  const second = entry(); release = await holdLock(live);
  const ahead = discard(live, headers, second.requestId); await waiting(live, 1);
  const behind = send(second); await waiting(live, 2);
  await release();
  assert.equal((await (await ahead).json()).data.committed, false);
  const refused = await behind;
  assert.equal(refused.status, 409); assert.equal(await code(refused), 'REQUEST_DISCARDED');
  assert.equal((await send({ ...second, requestId: randomUUID() })).status, 201);
  assert.equal(await live.db.businessTransaction.count(), 2, 'one per entry the user meant');
}));

test('a discarded request stays dead for every kind of posting, and only for its owner', () => withLive(async live => {
  const headers = await live.signIn(await live.user(), 'native'), call = live.as(headers), act = actions(call);
  const stranger = await live.signIn(await live.user(), 'native');
  const cash = await act.account('CASH', '1000'), product = await act.product(), customer = await act.customer();
  await act.opening(product.id, 10); const fresh = await act.product();
  const sale = await act.invoice(customer.id, [{ productId: product.id, quantity: 1, rate: '10' }]);
  const cases = [
    ['/erp/registers/accounts', { name: 'Late', kind: 'CASH', openingBalance: '5', openingDate: today }],
    ['/finished-stock/opening', { date: today, productId: fresh.id, quantity: 3 }],
    ['/sales/invoices', { date: today, customerId: customer.id, lines: [{ productId: product.id, quantity: 1, rate: '10' }] }],
    ['/sales/receipts', { date: today, invoiceId: sale.id, amount: '5', accountId: cash.id }],
    [`/sales/invoices/${sale.id}/cancel`, { date: today, notes: 'Undo' }],
    ['/erp/transactions', { date: today, kind: 'WITHDRAWAL', amount: '5', accountId: cash.id }],
    ['/customers', { name: 'Late' }], ['/suppliers', { name: 'Late' }], ['/products', { name: 'Late' }],
    ['/erp/registers/employees', { name: 'Late', joiningDate: today }], ['/erp/registers/expense-categories', { name: 'Late' }],
  ];
  const picture = async () => JSON.stringify(await live.db.$queryRaw`SELECT (SELECT count(*)::int FROM sale_invoices) i, (SELECT count(*)::int FROM sale_receipts) r,
    (SELECT count(*)::int FROM business_transactions) t, (SELECT count(*)::int FROM stock_movements) m, (SELECT count(*)::int FROM payment_accounts) a,
    (SELECT count(*)::int FROM customers) c, (SELECT count(*)::int FROM suppliers) s, (SELECT count(*)::int FROM products) p,
    (SELECT count(*)::int FROM employees) e, (SELECT count(*)::int FROM expense_categories) x`);
  const before = await picture();
  for (const [path, input] of cases) {
    const body = { requestId: randomUUID(), ...input };
    for (let i = 0; i < 2; i++) assert.equal((await (await discard(live, headers, body.requestId)).json()).data.committed, false, path);
    for (let i = 0; i < 2; i++) assert.equal((await call(path, { method: 'POST', status: 409, body })).error.code, 'REQUEST_DISCARDED', path);
    assert.deepEqual((await call('/erp/requests/' + body.requestId)).data, { requestId: body.requestId, committed: false, action: null, resultId: null, committedAt: null });
    const other = await discard(live, stranger, body.requestId);
    assert.equal(other.status, 409); assert.equal(await code(other), 'REQUEST_REUSED');
  }
  assert.equal(await picture(), before);
  // Nobody can discard, or be told about, someone else's recorded posting.
  const mine = { requestId: randomUUID(), date: today, kind: 'CONTRIBUTION', amount: '5', accountId: cash.id };
  const saved = await call('/erp/transactions', { method: 'POST', body: mine });
  assert.equal((await discard(live, stranger, mine.requestId)).status, 409);
  assert.equal((await call('/erp/transactions', { method: 'POST', body: mine })).data.id, saved.data.id, 'still replayed');
}));

test('sending and discarding at the same moment never disagree', () => withLive(async live => {
  const headers = await live.signIn(await live.user(), 'native'), act = actions(live.as(headers)), cash = await act.account();
  let recorded = 0, refused = 0;
  for (let round = 0; round < 24; round++) {
    const body = { requestId: randomUUID(), kind: 'CONTRIBUTION', amount: '1', accountId: cash.id, date: today };
    const post = () => live.send('/erp/transactions', { method: 'POST', headers, body }), drop = () => discard(live, headers, body.requestId);
    const calls = round % 2 ? [drop(), post(), post()] : [post(), drop(), post()];
    const replies = await Promise.all(calls), dropped = replies[round % 2 ? 0 : 1];
    const { data } = await dropped.json(), statuses = replies.filter(r => r !== dropped).map(r => r.status);
    assert.deepEqual(statuses, data.committed ? [201, 201] : [409, 409]);
    if (data.committed) recorded++; else refused++;
  }
  assert.equal(await live.db.businessTransaction.count(), recorded);
  assert.equal(recorded + refused, 24);
}));

test('a repeated customer, supplier or product is one record', () => withLive(async live => {
  const headers = await live.signIn(await live.user(), 'native'), call = live.as(headers);
  const stranger = live.as(await live.signIn(await live.user(), 'web'));
  for (const kind of ['customer', 'supplier', 'product']) {
    const path = `/${kind}s`, count = () => live.db[kind].count(), body = { requestId: randomUUID(), name: 'Same name', notes: 'First' };
    const copies = await Promise.all([1, 2, 3].map(() => live.send(path, { method: 'POST', headers, body })));
    assert.deepEqual(copies.map(r => r.status), [201, 201, 201]);
    const ids = (await Promise.all(copies.map(r => r.json()))).map(r => r.data.id);
    assert.equal(new Set(ids).size, 1); assert.equal(await count(), 1, kind);
    const { data: later } = await call(path, { method: 'POST', body });
    assert.equal(later.id, ids[0]); assert.equal('requestId' in later, false);
    assert.equal((await call('/erp/requests/' + body.requestId)).data.resultId, ids[0]);

    // A key belongs to one body and one person.
    assert.equal((await call(path, { method: 'POST', status: 409, body: { ...body, name: 'Other' } })).error.code, 'REQUEST_REUSED');
    await stranger(path, { method: 'POST', status: 409, body });
    assert.equal(await count(), 1);
    // Names are free, and clients that send no key work as they did.
    await call(path, { method: 'POST', body: { ...body, requestId: randomUUID() } });
    await stranger(path, { method: 'POST', body: { name: 'Same name' } });
    assert.equal(await count(), 3);
    await call(path, { method: 'POST', status: 400, body: { ...body, requestId: 'x' } });
    // A repeat after an edit answers with the record as it is, and changes nothing.
    await call(`${path}/${ids[0]}`, { method: 'PATCH', body: { name: 'Renamed', revision: 1 } });
    assert.equal((await call(path, { method: 'POST', body })).data.name, 'Renamed');
    await call(`${path}/${ids[0]}`, { method: 'PATCH', status: 400, body: { name: 'Renamed', revision: 2, requestId: randomUUID() } });
    assert.equal(await count(), 3);
  }
}));

test('a repeated employee or expense category is one record', () => withLive(async live => {
  const headers = await live.signIn(await live.user(), 'native'), call = live.as(headers);
  const stranger = live.as(await live.signIn(await live.user(), 'web'));
  for (const [path, model, extra] of [['/erp/registers/employees', 'employee', { joiningDate: today }], ['/erp/registers/expense-categories', 'expenseCategory', {}]]) {
    const count = () => live.db[model].count(), body = { requestId: randomUUID(), name: 'Same name', ...extra };
    const copies = await Promise.all([1, 2, 3].map(() => live.send(path, { method: 'POST', headers, body })));
    assert.deepEqual(copies.map(r => r.status), [201, 201, 201]);
    const rows = (await Promise.all(copies.map(r => r.json()))).map(r => r.data);
    assert.equal(new Set(rows.map(r => r.id)).size, 1); assert.equal(await count(), 1, model);
    assert.equal('requestId' in rows[0], false);
    assert.equal(await live.db.businessAudit.count({ where: { subjectId: rows[0].id } }), 1, 'one creation, one trace');
    assert.equal((await call(path, { method: 'POST', status: 409, body: { ...body, name: 'Other' } })).error.code, 'REQUEST_REUSED');
    await stranger(path, { method: 'POST', status: 409, body });
    await call(path, { method: 'POST', status: 400, body: { ...body, requestId: 'x' } });
    await call(`${path}/${rows[0].id}`, { method: 'PATCH', status: 400, body: { name: 'Renamed', ...extra, revision: 1, requestId: randomUUID() } });
    // Clients that send no key work as they did.
    await stranger(path, { method: 'POST', body: { name: 'Another name', ...extra } });
    assert.equal(await count(), 2);
  }
  // Two people can share a name. Two categories cannot, as before.
  await call('/erp/registers/employees', { method: 'POST', body: { requestId: randomUUID(), name: 'Same name', joiningDate: today } });
  assert.equal(await live.db.employee.count(), 3);
  await call('/erp/registers/expense-categories', { method: 'POST', status: 409, body: { requestId: randomUUID(), name: 'Same name' } });
}));

test('the phone app over a link that loses answers and delivers late', { skip: flutterMissing && 'Flutter is not installed' }, () => withLive(async live => {
  const headers = await live.signIn(await live.user(), 'native'), web = live.as(await live.signIn(await live.user(), 'web'));
  await actions(web).post('/erp/registers/accounts', { requestId: randomUUID(), name: 'Shared cash', kind: 'CASH', openingBalance: '0', openingDate: '2026-01-01' });
  const seen = new Set(), late = [];
  const link = createServer(async (request, response) => {
    const chunks = []; for await (const chunk of request) chunks.push(chunk);
    const text = Buffer.concat(chunks).toString(), { requestId, notes } = text ? JSON.parse(text) : {};
    const { host: _host, connection: _connection, 'content-length': _length, ...sent } = request.headers;
    const forward = () => fetch(live.base.replace('/api/v1', '') + request.url, { method: request.method, headers: sent, body: text || undefined });
    const first = requestId && !seen.has(requestId); seen.add(requestId);
    if (first && notes === 'late') { late.push(forward); return request.socket.destroy(); }
    const reply = await forward(), body = Buffer.from(await reply.arrayBuffer());
    if (first && notes === 'lost') return request.socket.destroy();
    response.writeHead(reply.status, { 'Content-Type': 'application/json' }); response.end(body);
  });
  await new Promise(resolve => link.listen(0, '127.0.0.1', resolve));
  try {
    await runPhone(`http://127.0.0.1:${link.address().port}/api/v1`, headers, '6');
    for (const kind of ['customer', 'supplier', 'product']) assert.equal(await live.db[kind].count(), 1, kind);
    assert.equal(late.length, 1);
    const arrival = await late[0]();
    assert.equal(arrival.status, 409); assert.equal(await code(arrival), 'REQUEST_DISCARDED');
    // 30 lost but recorded, 50 given up and entered again.
    assert.deepEqual((await live.db.businessTransaction.findMany({ orderBy: { number: 'asc' } })).map(row => Number(row.amount)), [30, 50]);
  } finally { link.closeAllConnections(); link.close(); }
}));
