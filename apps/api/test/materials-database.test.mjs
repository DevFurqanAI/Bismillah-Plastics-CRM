// Materials: buying, recycling, can making, corrections, search and the refusal
// of clients that only know finished products. Figures are worked out by hand.
import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { actions, daysAgo, today, withLive } from './live-harness.mjs';

const n = Number;
async function start(live) {
  const owner = await live.user(), headers = await live.signIn(owner, 'native'), call = live.as(headers), act = actions(call);
  const get = path => call(path).then(result => result.data);
  const refuse = async (kind, body, code) => assert.equal((await call('/erp/transactions', { method: 'POST', status: 409, body: { requestId: randomUUID(), date: today, kind, ...body } })).error.code, code);
  const back = (id, lines, extra = {}, status) => act.post(`/erp/transactions/${id}/returns`, { requestId: randomUUID(), date: today, notes: 'Sent back', lines, ...extra }, status);
  const state = async () => JSON.stringify(await live.db.$queryRaw`SELECT (SELECT count(*)::int FROM business_transactions) t, (SELECT count(*)::int FROM supply_lines) l,
    (SELECT count(*)::int FROM material_movements) m, (SELECT count(*)::int FROM stock_movements) s, (SELECT count(*)::int FROM erp_requests) r,
    (SELECT sum(quantity)::text FROM materials) q, (SELECT sum(quantity)::text FROM finished_stock) f, (SELECT sum(amount)::text FROM account_entries) c, (SELECT sum(amount)::text FROM party_entries) p`);
  /// The running totals are always the sum of their movements.
  const reconcile = async () => assert.deepEqual(await live.db.$queryRaw`SELECT m.name FROM materials m WHERE quantity <> coalesce((SELECT sum(quantity) FROM material_movements v WHERE v.material_id = m.id),0)
    UNION ALL SELECT p.product_id::text FROM finished_stock p WHERE quantity <> (SELECT sum(quantity) FROM stock_movements v WHERE v.product_id = p.product_id)`, []);
  return { owner, headers, call, act, get, refuse, back, state, reconcile, on: async id => n((await get('/materials/' + id)).quantity),
    cans: async id => (await live.db.finishedStock.findUnique({ where: { productId: id } }))?.quantity ?? 0 };
}

test('a bill of materials and services raises material stock, the supplier balance and nothing else', () => withLive(async live => {
  const s = await start(live), { act, on } = s;
  const bank = await act.account('BANK', '10000'), supplier = await act.supplier(), freight = await act.category();
  const can = await act.product({ costPrice: '50' }); await act.opening(can.id, 7);
  const dana = await act.material(), external = await act.material('RECYCLED_DANA_PURCHASED'), scrap = await act.material('SCRAP'), blue = await act.material('COLOUR', { unit: 'L' });
  const buy = (lines, extra) => act.transaction('PURCHASE', { supplierId: supplier.id, lines, ...extra });
  // 12.345 x 200.10 = 2,470.2345, 80.5 x 100 = 8,050, 30.25 x 40 = 1,210, 1.5 x 300 = 450; freight 500. Total 12,680.23.
  const bill = await buy([{ materialId: dana.id, quantity: '12.345', rate: '200.10' }, { materialId: external.id, quantity: '80.5', rate: '100' }, { materialId: scrap.id, quantity: '30.25', rate: '40' },
    { materialId: blue.id, quantity: '1.5', rate: '300' }, { categoryId: freight.id, description: 'Truck from Karachi', amount: '500' }], { paid: '2680.23', accountId: bank.id });
  assert.deepEqual([n(bill.amount), bill.outstanding, bill.effectiveStatus, bill.lines.length, bill.supplies.length], [12680.23, '10000.00', 'PARTIALLY_PAID', 0, 5]);
  assert.deepEqual(await Promise.all([dana, external, scrap, blue].map(m => on(m.id))), [12.345, 80.5, 30.25, 1.5]);
  assert.equal(await s.cans(can.id), 7, 'nothing bought is finished stock');
  const { financial: f, positions: p, stock, cashFlow, expenses } = await act.summary();
  // Only the freight is an expense. The materials reach profit through standard cost when cans are sold.
  assert.deepEqual([f.purchases, f.expenses, f.billedExpenses, f.net, p.payable, p.bank, stock.quantity, stock.valuation].map(n), [12680.23, 500, 500, -500, 10000, 7319.77, 7, 350]);
  assert.deepEqual([expenses.map(row => n(row.amount)), cashFlow.map(row => n(row.amount))], [[500], [-2680.23]]);
  assert.equal(n((await act.summary()).trend.at(-1).expenses), 500);
  assert.equal(n((await s.call('/erp/ledgers/suppliers/' + supplier.id)).balance), 10000);

  // On credit, as a draft, and reversed.
  const draft = await buy([{ materialId: dana.id, quantity: '5', rate: '200' }], { draft: true });
  assert.equal(await on(dana.id), 12.345);
  await act.post(`/erp/transactions/${draft.id}/receive`, { requestId: randomUUID() });
  assert.deepEqual([await on(dana.id), n((await act.summary()).positions.payable)], [17.345, 11000]);
  await act.reverse(draft.id);
  assert.deepEqual([await on(dana.id), n((await act.summary()).positions.payable)], [12.345, 10000]);
  const service = await buy([{ categoryId: freight.id, description: 'Machine repair', amount: '750.50' }], { discount: '50.50' });
  assert.equal(service.acceptsReturn, false, 'a service cannot be sent back');
  assert.equal(n((await act.summary()).financial.billedExpenses), 1200);
  await act.reverse(service.id);
  assert.deepEqual([(await act.summary()).financial.net, (await act.summary()).positions.payable].map(n), [-500, 10000]);

  // Refusals leave no trace.
  const own = await act.material('RECYCLED_DANA_INTERNAL'), bags = await act.material('OTHER', { unit: 'PIECE' }), before = await s.state();
  await s.refuse('PURCHASE', { supplierId: supplier.id, lines: [{ productId: can.id, quantity: 5, rate: '10' }] }, 'LEGACY_PURCHASE');
  await s.refuse('PURCHASE', { supplierId: supplier.id, lines: [{ materialId: own.id, quantity: '5', rate: '10' }] }, 'INTERNAL_MATERIAL');
  await s.refuse('PURCHASE', { supplierId: supplier.id, lines: [{ materialId: bags.id, quantity: '1.5', rate: '10' }] }, 'WHOLE_UNITS');
  await s.refuse('PURCHASE', { supplierId: supplier.id, lines: [{ materialId: dana.id, quantity: '0.001', rate: '1' }, { materialId: scrap.id, quantity: '1', rate: '40' }] }, 'ZERO_VALUE');
  await act.transaction('PURCHASE', { supplierId: supplier.id, lines: [{ materialId: can.id, quantity: '5', rate: '10' }] }, 404);
  assert.equal(await s.state(), before);
  await s.reconcile();
}));

test('goods go back by exact weight at the price they were billed at, however many steps it takes', () => withLive(async live => {
  const s = await start(live), { act, on } = s, supplier = await act.supplier(), dana = await act.material(), blue = await act.material('COLOUR'), freight = await act.category();
  // 10.5 x 100 + 3 x 50 + 300 = 1,500; less 100, plus 40 = 1,440.
  const bill = await act.transaction('PURCHASE', { supplierId: supplier.id, discount: '100', charges: '40', lines: [
    { materialId: dana.id, quantity: '10.5', rate: '100' }, { materialId: blue.id, quantity: '3', rate: '50' }, { categoryId: freight.id, description: 'Freight', amount: '300' }] });
  const [danaLine, blueLine, freightLine] = bill.supplies.map(row => row.id);
  // The freight bears a fifth of the discount and charges: 300 - 20 + 8.
  assert.equal(n((await act.summary()).financial.billedExpenses), 288);
  const quote = await s.call(`/erp/transactions/${bill.id}/return-quote`, { method: 'POST', status: 200, body: { lines: [{ lineId: danaLine, quantity: '3.5' }] } });
  assert.deepEqual([quote.data.amount, quote.data.lines[0].quantity], ['336.00', '3.500'], '350 - 23.33 + 9.33');
  const values = [];
  for (const quantity of ['3.333', '3.333', '3.834']) values.push(n((await s.back(bill.id, [{ lineId: danaLine, quantity }])).amount));
  assert.equal(Math.round(values.reduce((a, b) => a + b) * 100), 100800, '1,050 - 70 + 28, to the paisa');
  assert.equal(await on(dana.id), 0);
  assert.equal((await s.get('/erp/transactions/' + bill.id)).returnStatus, 'PARTIAL');
  const code = async (lines) => (await s.call(`/erp/transactions/${bill.id}/returns`, { method: 'POST', status: 409, body: { requestId: randomUUID(), date: today, notes: 'x', lines } })).error.code;
  assert.equal(await code([{ lineId: danaLine, quantity: '0.001' }]), 'RETURN_EXCEEDS');
  assert.equal(await code([{ lineId: freightLine, quantity: '1' }]), 'INVALID_RETURN');
  const last = await s.back(bill.id, [{ lineId: blueLine, quantity: '3' }]);
  const full = await s.get('/erp/transactions/' + bill.id);
  assert.deepEqual([full.returnStatus, full.acceptsReturn, full.outstanding], ['FULL', false, '288.00'], 'only the freight is still owed');
  assert.equal((await s.call(`/erp/transactions/${bill.id}/reverse`, { method: 'POST', status: 409, body: { requestId: randomUUID(), date: today, notes: 'x' } })).error.code, 'RETURNS_EXIST');
  await act.reverse(last.id);
  assert.deepEqual([await on(blue.id), (await s.get('/erp/transactions/' + bill.id)).outstanding], [3, '432.00']);
  await s.reconcile();
}));

test('recycling turns scrap into our own dana and touches no money', () => withLive(async live => {
  const s = await start(live), { act, on } = s;
  const scrap = await act.material('SCRAP'), own = await act.material('RECYCLED_DANA_INTERNAL'), external = await act.material('RECYCLED_DANA_PURCHASED');
  await act.materialOpening(scrap.id, '100');
  const money = async () => { const { financial, positions, cashFlow } = await act.summary(); return JSON.stringify([financial, positions, cashFlow]); }, before = await money();
  const run = await act.transaction('RECYCLING', { scrapId: scrap.id, scrapQuantity: '60.5', danaId: own.id, danaQuantity: '51.275', notes: 'Night shift' });
  assert.deepEqual(run.supplies.map(row => [row.description, n(row.quantity)]), [[scrap.name, -60.5], [own.name, 51.275]]);
  assert.deepEqual([n(run.amount), await on(scrap.id), await on(own.id)], [0, 39.5, 51.275]);
  assert.equal(await money(), before);
  const history = async id => (await s.get(`/materials/${id}/movements`)).map(row => [row.kind, n(row.quantity)]);
  assert.deepEqual([await history(scrap.id), await history(own.id)], [[['SCRAP_USED', -60.5], ['OPENING', 100]], [['RECYCLED', 51.275]]]);
  const kept = await s.state(), body = { scrapId: scrap.id, scrapQuantity: '1', danaId: own.id, danaQuantity: '1' };
  await s.refuse('RECYCLING', { ...body, scrapQuantity: '39.501' }, 'INSUFFICIENT_STOCK');
  await s.refuse('RECYCLING', { ...body, scrapId: own.id }, 'MATERIAL_CLASS');
  await s.refuse('RECYCLING', { ...body, danaId: external.id }, 'MATERIAL_CLASS');
  assert.equal(await s.state(), kept, 'both sides or neither');
  const undone = await act.reverse(run.id);
  assert.deepEqual([undone.effectiveStatus, await on(scrap.id), await on(own.id)], ['REVERSAL', 100, 0]);
  assert.equal(await money(), before);
  await s.reconcile();
}));

test('cans are made from pure or recycled dana, never both, and undone as a whole', () => withLive(async live => {
  const s = await start(live), { act, on } = s;
  // Two products of one name: the 5L can in pure and in recycled dana.
  const can = await act.product({ name: 'Can', size: '5L', variant: 'PURE', costPrice: '50' }), green = await act.product({ name: 'Can', size: '5L', variant: 'RECYCLED', costPrice: '30' });
  const other = await act.material('OTHER'), plain = await act.product();
  const [pure, external, own, blue, red] = await Promise.all(['PURE_DANA', 'RECYCLED_DANA_PURCHASED', 'RECYCLED_DANA_INTERNAL', 'COLOUR', 'COLOUR'].map(kind => act.material(kind)));
  const external2 = await act.material('RECYCLED_DANA_PURCHASED');
  for (const m of [pure, external, external2, own, blue, red, other]) await act.materialOpening(m.id, '100');
  const make = (product, used) => act.transaction('PRODUCTION', { productId: product.id, quantity: 10, materials: used.map(([m, quantity, basis]) => ({ materialId: m.id, quantity, ...(basis ? { basis } : {}) })) });
  const first = await make(can, [[pure, '12.5'], [blue, '0.25']]);
  assert.deepEqual(first.supplies.map(row => [n(row.quantity), row.basis]), [[-12.5, 'ESTIMATED'], [-0.25, 'ESTIMATED']], 'an estimate unless said otherwise');
  const second = await make(green, [[external, '12.001', 'MEASURED']]);
  assert.equal(second.supplies[0].basis, 'MEASURED');
  await make(green, [[own, '9.999'], [red, '1']]);
  // Both sources in one entry, each from its own balance.
  const both = await make(green, [[external, '7.25'], [own, '2.125'], [blue, '0.5']]);
  assert.deepEqual(both.supplies.map(row => [row.classification, n(row.quantity)]), [['RECYCLED_DANA_PURCHASED', -7.25], ['RECYCLED_DANA_INTERNAL', -2.125], ['COLOUR', -0.5]]);
  assert.deepEqual([await s.cans(can.id), await s.cans(green.id), await on(pure.id), await on(external.id), await on(own.id), await on(blue.id), await on(red.id)], [10, 30, 87.5, 80.749, 87.876, 99.25, 99]);
  const used = Object.fromEntries((await s.get('/materials/report')).filter(row => row.id !== external2.id).map(row => [row.classification, n(row.used)]));
  assert.deepEqual([used.RECYCLED_DANA_PURCHASED, used.RECYCLED_DANA_INTERNAL], [19.251, 12.124], 'bought and own recycled dana stay apart');
  const { financial, stock } = await act.summary();
  assert.deepEqual([financial.net, financial.purchases, stock.valuation].map(n), [0, 0, 1400], 'making cans is not income');

  const kept = await s.state(), one = (product, ...used) => ({ productId: product.id, quantity: 1, materials: used.map(m => ({ materialId: m.id, quantity: '1' })) });
  await s.refuse('PRODUCTION', one(can, pure, external), 'MIXED_DANA');
  await s.refuse('PRODUCTION', one(green, pure, external, own, blue), 'MIXED_DANA');
  await s.refuse('PRODUCTION', one(green, external, external2), 'ONE_DANA');
  await s.refuse('PRODUCTION', one(green, pure), 'VARIANT_MISMATCH');
  await s.refuse('PRODUCTION', one(can, own), 'VARIANT_MISMATCH');
  await s.refuse('PRODUCTION', one(can, external, own), 'VARIANT_MISMATCH');
  await s.refuse('PRODUCTION', one(plain, pure), 'VARIANT_REQUIRED');
  await s.refuse('PRODUCTION', one(can, pure, blue, red), 'ONE_COLOUR');
  await s.refuse('PRODUCTION', one(can, blue), 'DANA_REQUIRED');
  await s.refuse('PRODUCTION', one(can, pure, other), 'MATERIAL_CLASS');
  await s.refuse('PRODUCTION', { productId: can.id, quantity: 1 }, 'MATERIALS_REQUIRED');
  // One source is enough and the other is not: neither is touched.
  await s.refuse('PRODUCTION', { productId: green.id, quantity: 1, materials: [{ materialId: external.id, quantity: '1' }, { materialId: own.id, quantity: '87.877' }] }, 'INSUFFICIENT_STOCK');
  assert.equal(await s.state(), kept);

  await act.reverse(first.id);
  assert.deepEqual([await s.cans(can.id), await on(pure.id), await on(blue.id)], [0, 100, 99.5]);
  await act.reverse(both.id);
  assert.deepEqual([await s.cans(green.id), await on(external.id), await on(own.id), await on(blue.id)], [20, 87.999, 90.001, 100]);
  const made = (await s.get('/erp/reports/breakdown?group=product-production')).map(row => [row.name, row.amount]).sort();
  assert.deepEqual(made, [['Can (Pure)', '0'], ['Can (Recycled)', '20']], 'materials are not counted as cans');
  assert.deepEqual((await s.call(`/erp/transactions?kind=PRODUCTION&materialId=${external.id}`)).data.map(row => row.id).sort(), [second.id, both.id, both.reversal?.id ?? (await s.get('/erp/transactions/' + both.id)).reversal.id].sort());
  await s.reconcile();
}));

test('adjustments, damage and counts keep each material in its own unit', () => withLive(async live => {
  const s = await start(live), { act, on } = s;
  const dana = await act.material('PURE_DANA', { lowStockThreshold: '50' }), bags = await act.material('OTHER', { unit: 'BAG', lowStockThreshold: '2' });
  await act.materialOpening(dana.id, '100', daysAgo(20)); await act.materialOpening(bags.id, '4.5', daysAgo(20));
  await act.materialOpening(dana.id, '1', today, 409);
  await act.transaction('MATERIAL_ADJUSTMENT', { date: daysAgo(10), materialId: dana.id, quantity: '-10.5', notes: 'Spilt' });
  const damage = await act.transaction('MATERIAL_DAMAGE', { date: daysAgo(9), materialId: dana.id, quantity: '20', notes: 'Wet' });
  const count = await act.transaction('MATERIAL_COUNT', { date: daysAgo(5), materialId: dana.id, countedQuantity: '48.25' });
  assert.deepEqual([count.supplies[0].bookQuantity, count.supplies[0].countedQuantity, count.supplies[0].quantity].map(n), [69.5, 48.25, -21.25]);
  assert.equal(await on(dana.id), 48.25);
  const agrees = await act.transaction('MATERIAL_COUNT', { date: daysAgo(4), materialId: dana.id, countedQuantity: '48.25' });
  assert.equal(n(agrees.supplies[0].quantity), 0);
  assert.equal((await s.get(`/materials/${dana.id}/movements`)).length, 4, 'a count that agrees moves nothing');
  await s.refuse('MATERIAL_COUNT', { date: daysAgo(6), materialId: dana.id, countedQuantity: '48.25' }, 'STOCK_DATE_CONFLICT');
  await s.refuse('MATERIAL_DAMAGE', { materialId: dana.id, quantity: '48.251', notes: 'x' }, 'INSUFFICIENT_STOCK');
  const { lowMaterials, financial, stock } = await act.summary();
  assert.deepEqual(lowMaterials.map(row => [row.name, row.unit, n(row.quantity)]), [[dana.name, 'KG', 48.25]]);
  assert.deepEqual([financial.net, stock.quantity], ['0', '0'], 'no value is invented for lost materials');
  assert.deepEqual((await act.summary('?to=' + daysAgo(15))).lowMaterials, [], 'as it stood that day');
  assert.deepEqual((await s.call('/materials?stock=low')).data.map(row => row.id), [dana.id]);

  const row = async query => (await s.get('/materials/report?' + query)).find(item => item.id === dana.id);
  const columns = item => [item.opening, item.purchased, item.returned, item.recycled, item.used, item.damaged, item.adjusted, item.closing].map(n);
  assert.deepEqual(columns(await row('')), [100, 0, 0, 0, 0, 20, -31.75, 48.25]);
  assert.deepEqual(columns(await row(`from=${daysAgo(9)}&to=${daysAgo(8)}`)), [89.5, 0, 0, 0, 0, 20, 0, 69.5]);
  await act.reverse(damage.id);
  assert.deepEqual(columns(await row('')), [100, 0, 0, 0, 0, 0, -31.75, 68.25], 'a reversal counts against what it reverses');

  // The unit and class are fixed once used; the name and threshold are not.
  const now = await s.get('/materials/' + dana.id), edit = (body, status) => s.call('/materials/' + dana.id, { method: 'PATCH', status, body: { name: 'Lotte dana', classification: 'PURE_DANA', unit: 'KG', revision: now.revision, ...body } });
  assert.equal((await edit({ unit: 'BAG' }, 409)).error.code, 'MATERIAL_IN_USE');
  assert.equal((await edit({ classification: 'SCRAP' }, 409)).error.code, 'MATERIAL_IN_USE');
  await edit({}); await edit({}, 409);
  assert.equal((await s.get('/erp/transactions/' + count.id)).supplies[0].description, dana.name, 'history keeps the name it was recorded under');
  await s.reconcile();
}));

test('stock cannot be spent twice, and a repeated request is one entry', () => withLive(async live => {
  const s = await start(live), { act, on } = s;
  const scrap = await act.material('SCRAP'), own = await act.material('RECYCLED_DANA_INTERNAL'), can = await act.product({ variant: 'RECYCLED' });
  await act.materialOpening(scrap.id, '10'); await act.materialOpening(own.id, '10');
  const send = body => live.send('/erp/transactions', { method: 'POST', headers: s.headers, body: { requestId: randomUUID(), date: today, ...body } }).then(reply => reply.status);
  const sorted = async requests => (await Promise.all(requests)).sort();
  assert.deepEqual(await sorted(Array.from({ length: 5 }, () => send({ kind: 'PRODUCTION', productId: can.id, quantity: 1, materials: [{ materialId: own.id, quantity: '4' }] }))), [201, 201, 409, 409, 409]);
  assert.deepEqual([await on(own.id), await s.cans(can.id)], [2, 2]);
  const same = { requestId: randomUUID(), kind: 'RECYCLING', scrapId: scrap.id, scrapQuantity: '3', danaId: own.id, danaQuantity: '2' };
  assert.deepEqual(await sorted(Array.from({ length: 4 }, () => send(same))), [201, 201, 201, 201]);
  assert.deepEqual([await on(scrap.id), await on(own.id)], [7, 4]);
  const key = randomUUID(), material = { requestId: key, name: 'Twice', classification: 'SCRAP', unit: 'KG' };
  await Promise.all([1, 2, 3].map(() => act.post('/materials', material)));
  assert.equal(await live.db.material.count({ where: { name: 'Twice' } }), 1);
  // Discarded before it arrives, it can never be recorded.
  const lost = randomUUID();
  await s.call('/erp/requests/discard', { method: 'POST', status: 200, body: { requestId: lost } });
  await s.refuse('RECYCLING', { ...same, requestId: lost }, 'REQUEST_DISCARDED');
  await s.reconcile();
}));

test('a capacity is found however it is written, and is not taken for a count', () => withLive(async live => {
  const s = await start(live), { act } = s;
  const names = async (path, search) => (await s.call(`${path}?search=${encodeURIComponent(search)}`)).data.map(row => row.name).sort();
  await act.product({ name: 'Water can', size: '5L' }); await act.product({ name: 'Oil can 5 l blue' }); await act.product({ name: 'Drum', size: '15 L' });
  await act.product({ name: 'Mini', size: '0.5L' }); await act.product({ name: 'Pack of 5 lids' }); await act.product({ name: 'Jerry can', size: '5 Litre', notes: 'recycled, code JC-77' });
  for (const path of ['/products', '/finished-stock']) {
    for (const search of ['5L', '5 L', '5l', ' 5  l ']) assert.deepEqual(await names(path, search), ['Jerry can', 'Oil can 5 l blue', 'Water can'], path + search);
    assert.deepEqual(await names(path, '0.5 l'), ['Mini']);
    assert.deepEqual(await names(path, '15l'), ['Drum']);
    assert.deepEqual(await names(path, '5L can blue'), ['Oil can 5 l blue']);
    assert.deepEqual(await names(path, 'can water'), ['Water can']);
    assert.deepEqual(await names(path, 'jc-77'), ['Jerry can']);
    assert.deepEqual(await names(path, '%'), []);
  }
  const kinds = { PURE_DANA: 'Lotte', RECYCLED_DANA_PURCHASED: 'Market', RECYCLED_DANA_INTERNAL: 'Factory', SCRAP: 'Broken cans', COLOUR: 'Blue' };
  for (const [kind, name] of Object.entries(kinds)) await act.material(kind, { name });
  assert.deepEqual(await names('/materials', 'recycled'), ['Factory', 'Market']);
  assert.deepEqual(await names('/materials', 'pure dana'), ['Lotte']);
  assert.deepEqual((await s.call('/materials?classification=SCRAP')).data.map(row => row.name), ['Broken cans']);
}));

test('clients that only know finished products are turned away, and old purchase drafts can only be cancelled', () => withLive(async live => {
  const s = await start(live), { act } = s, supplier = await act.supplier(), can = await act.product();
  const old = { ...s.headers, 'X-BP-Features': 'settlement' };
  const status = headers => live.send('/products', { headers }).then(reply => reply.status);
  assert.equal(await status(old), 200, 'until the first material exists');
  const refused = await live.send('/erp/transactions', { method: 'POST', headers: old, body: { requestId: randomUUID(), date: today, kind: 'PURCHASE', supplierId: supplier.id, lines: [{ productId: can.id, quantity: 5, rate: '10' }] } });
  assert.deepEqual([refused.status, (await refused.json()).error.code], [409, 'LEGACY_PURCHASE'], 'but it already cannot buy finished products');
  // As version 1.2 left it: a draft that would have put bought goods into finished stock.
  const draft = await live.db.businessTransaction.create({ data: { kind: 'PURCHASE', state: 'DRAFT', date: new Date(today), supplierId: supplier.id, partyName: supplier.name, subtotal: 50, amount: 50, actorId: s.owner.id,
    lines: { create: [{ productId: can.id, productName: can.name, quantity: 5, rate: 10, total: 50 }] } } });
  assert.equal((await s.call(`/erp/transactions/${draft.id}/receive`, { method: 'POST', status: 409, body: { requestId: randomUUID() } })).error.code, 'LEGACY_PURCHASE');
  assert.equal((await act.reverse(draft.id)).state, 'CANCELLED');
  assert.equal(await s.cans(can.id), 0);
  await act.material();
  assert.deepEqual([await status(old), await status(s.headers)], [426, 200]);
}));

test('pure and recycled cans are separate products with their own stock, price, cost and history', () => withLive(async live => {
  const s = await start(live), { act } = s, customer = await act.customer(), other = await act.customer();
  const pure = await act.product({ name: 'Water can', size: '5 L', variant: 'PURE', sellingPrice: '120', costPrice: '80' });
  const recycled = await act.product({ name: 'Water can', size: '5L', variant: 'RECYCLED', sellingPrice: '90', costPrice: '55' });
  const unset = await act.product({ name: 'Old can', size: '5L' });
  await act.opening(pure.id, 20); await act.opening(recycled.id, 20);
  assert.equal(unset.variant, null);
  const price = (id, rate) => s.call('/sales/prices', { method: 'PUT', body: { customerId: customer.id, productId: id, rate, expectedRevision: 0 } });
  await price(pure.id, '115'); await price(recycled.id, '85');
  const prices = await s.get('/sales/prices/' + customer.id + '?search=recycled');
  assert.deepEqual(prices.map(row => [row.product.variant, n(row.rate)]), [['RECYCLED', 85]]);

  // 3 x 115 + 5 x 85 = 770, costing 3 x 80 + 5 x 55 = 515.
  const sale = await act.invoice(customer.id, [{ productId: pure.id, quantity: 3, rate: '115' }, { productId: recycled.id, quantity: 5, rate: '85' }]);
  assert.deepEqual(sale.lines.map(row => row.productName).sort(), ['Water can (Pure)', 'Water can (Recycled)']);
  assert.deepEqual([await s.cans(pure.id), await s.cans(recycled.id)], [17, 15]);
  const { financial } = await act.summary();
  assert.deepEqual([financial.sales, financial.cogs].map(n), [770, 515]);
  const report = async query => (await s.get('/erp/reports/breakdown?group=product-sales' + query)).map(row => [row.name, n(row.amount)]);
  assert.deepEqual(await report(''), [['Water can (Recycled)', 425], ['Water can (Pure)', 345]]);
  assert.deepEqual(await report('&variant=PURE'), [['Water can (Pure)', 345]]);
  assert.deepEqual(await report('&search=' + encodeURIComponent('recycled 5 l')), [['Water can (Recycled)', 425]]);
  await s.call('/erp/reports/breakdown?group=customer-sales&variant=PURE', { status: 400 });

  const ids = async (path, query) => (await s.get(path + '?' + new URLSearchParams(query))).map(row => row.id);
  for (const path of ['/products', '/finished-stock']) {
    assert.deepEqual(await ids(path, { variant: 'PURE' }), [pure.id]);
    assert.deepEqual(await ids(path, { variant: 'RECYCLED', search: '5L' }), [recycled.id]);
    assert.deepEqual(await ids(path, { variant: 'NONE' }), [unset.id]);
    assert.deepEqual(await ids(path, { search: '5l pure can' }), [pure.id]);
  }

  // Reclassified once, freely; after there is history, not at all.
  const change = (row, variant, status = 200) => s.call('/products/' + row.id, { method: 'PATCH', status, body: { name: row.name, revision: row.revision, ...(variant === undefined ? {} : { variant }) } });
  const first = (await change(unset, 'PURE')).data, second = (await change(first, 'RECYCLED')).data;
  assert.equal((await change(second)).data.variant, 'RECYCLED', 'left out, it is kept');
  for (const variant of ['RECYCLED', null]) assert.equal((await change(pure, variant, 409)).error.code, 'VARIANT_FIXED');
  await assert.rejects(live.db.product.update({ where: { id: pure.id }, data: { variant: 'RECYCLED' } }), /product_variant_is_fixed|history/);

  // The database refuses what the service would, whoever writes it.
  const [dana, own, external] = await Promise.all(['PURE_DANA', 'RECYCLED_DANA_INTERNAL', 'RECYCLED_DANA_PURCHASED'].map(kind => act.material(kind)));
  const write = (product, ...used) => live.db.businessTransaction.create({ data: { kind: 'PRODUCTION', state: 'POSTED', date: new Date(today), actorId: s.owner.id, postedAt: new Date(), postedBy: s.owner.id,
    lines: { create: { productId: product.id, productName: product.name, quantity: 1, rate: '0', total: '0' } },
    supplies: { create: used.map((m, position) => ({ position, materialId: m.id, description: m.name, classification: m.classification, unit: m.unit, quantity: '-1', basis: 'ESTIMATED' })) } } });
  for (const bad of [[pure, dana, own], [recycled, dana], [pure, own], [pure, external, own], [second, dana]]) await assert.rejects(write(...bad), /production_matches_variant|does not match/);
  await write(pure, dana); await write(recycled, own, external);
  assert.equal(await live.db.customerPrice.count({ where: { customerId: other.id } }), 0);
}));
