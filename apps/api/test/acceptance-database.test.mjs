// The factory month in acceptance.mjs, entered through both kinds of session and
// finished on the real Flutter client, compared with the figures on paper.
import test from 'node:test';
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { actions, withLive } from './live-harness.mjs';
import { expected, play } from './acceptance.mjs';
import { flutterMissing, runPhone } from './phone.mjs';

const pick = (source, names) => Object.fromEntries(Object.keys(names).map(name => [name, Number(source[name])]));
test('a factory month closes at the figures worked out on paper', { skip: flutterMissing && 'Flutter is not installed' }, () => withLive(async live => {
  const owner = await live.user(), web = live.as(await live.signIn(owner, 'web')), headers = await live.signIn(owner, 'native'), native = live.as(headers);
  const { sale } = await play(web, native);
  await runPhone(live.base, headers, '5');
  for (const [client, call] of Object.entries({ web, native })) {
    const { data } = await call('/erp/reports/summary');
    assert.deepEqual(pick(data.financial, expected.financial), expected.financial, client);
    assert.deepEqual(pick(data.positions, expected.positions), expected.positions, client);
    // The charts are drawn from the series, so it must add up to the figures beside them.
    assert.equal(data.series.step, 'month');
    for (const key of ['sales', 'purchases', 'expenses', 'cogs', 'inventoryLoss', 'net']) {
      assert.equal(data.series.points.reduce((sum, point) => sum + Math.round(Number(point[key]) * 100), 0), Math.round(Number(data.financial[key]) * 100), key);
    }
    assert.equal(Number(data.stock.valuation), expected.valuation);
    for (const scope of ['customers', 'suppliers', 'accounts']) {
      const rows = (await call(scope === 'accounts' ? '/erp/registers/accounts' : '/' + scope)).data;
      for (const [name, balance] of Object.entries(expected[scope])) {
        const statement = await call(`/erp/ledgers/${scope}/${rows.find(row => row.name === name).id}?pageSize=100`);
        assert.equal(Number(statement.balance), balance, name);
        // The entries themselves, not just the total the server states.
        assert.equal(statement.data.reduce((sum, row) => sum + Math.round(Number(row.amount) * 100), 0) / 100, balance, name + ' entries');
      }
    }
    for (const row of (await call('/finished-stock')).data) assert.equal(row.stock.quantity, expected.stock[row.name], row.name);
    for (const row of (await call('/materials')).data) assert.equal(Number(row.quantity), expected.materials[row.name], row.name);
    // A statement names the same vouchers the customer was handed.
    const chenab = (await call('/customers?search=Chenab')).data[0].id;
    const vouchers = (await call(`/erp/ledgers/customers/${chenab}`)).data.map(row => row.reference.split('-')[0]);
    assert.deepEqual(vouchers, ['TXN', 'INV', 'REC', 'SRN']);
    const net = (await call('/erp/reports/breakdown?group=product-sales')).data.reduce((sum, row) => sum + Number(row.net), 0);
    assert.equal(net, expected.financial.sales, 'sales by product');
    const byCustomer = (await call('/erp/reports/breakdown?group=customer-sales')).data.reduce((sum, row) => sum + Number(row.amount), 0);
    assert.equal(byCustomer, expected.financial.sales, 'sales by customer');
    assert.equal(Number((await call('/sales/invoices/' + sale.id)).data.outstanding), 26640);
  }
}));

// The phone's layout and document tests read what this server really answers.
// Run once when a reply changes shape:  BP_RECORD=1 npm run test:db:isolated -w @bp/api -- acceptance
test('record the replies the phone tests use', { skip: !process.env.BP_RECORD && 'set BP_RECORD to rewrite month.json' }, () => withLive(async live => {
  const owner = await live.user('SUPER_ADMIN'), web = live.as(await live.signIn(owner, 'web')), native = live.as(await live.signIn(owner, 'native'));
  const ids = await play(web, native), act = actions(web);
  const named = async (path, name) => (await web(path + '?search=' + encodeURIComponent(name))).data[0];
  const can = await named('/products', 'Water can'), granules = await named('/materials', 'HDPE'), own = await named('/materials', 'Own recycled');
  const jerry = await act.post('/products', { name: 'Jerry can', size: '5L', variant: 'RECYCLED', sellingPrice: '90', costPrice: '55', lowStockThreshold: 50 });
  const market = await act.post('/materials', { requestId: crypto.randomUUID(), name: 'Market recycled dana', classification: 'RECYCLED_DANA_PURCHASED', unit: 'KG', lowStockThreshold: '40' });
  await act.materialOpening(market.id, '30.5');
  await act.transaction('PRODUCTION', { productId: jerry.id, quantity: 20, materials: [{ materialId: market.id, quantity: '12.25' }, { materialId: own.id, quantity: '9.125', basis: 'MEASURED' }] });
  await act.transaction('ADJUSTMENT', { productId: can.id, quantity: -1, notes: 'Given as a sample to a new shop' });
  await act.transaction('MATERIAL_ADJUSTMENT', { materialId: granules.id, quantity: '-1.5', notes: 'Swept up' });
  await act.transaction('MATERIAL_DAMAGE', { materialId: granules.id, quantity: '2.25', notes: 'Wet bag' });
  await act.transaction('MATERIAL_COUNT', { materialId: granules.id, countedQuantity: '295.125' });
  const month = {}, keep = async path => { month[path.split('?')[0]] = await native(path); };
  for (const path of ['/auth/me', '/access/me', '/customers', '/suppliers', '/products', '/materials', '/materials/report', '/sales/invoices', '/sales/receipts', '/finished-stock',
    '/erp/registers/accounts', '/erp/registers/employees', '/erp/registers/expense-categories', '/erp/reports/summary', '/erp/settings', '/auth/sessions', '/auth/recovery', '/erp/audit',
    '/erp/reports/breakdown?group=customer-sales']) await keep(path);
  for (const [scope, people] of Object.entries({ customers: ['ravi', 'chenab'], suppliers: ['lahore', 'faisal'] })) for (const who of people) {
    for (const path of ['/erp/ledgers/' + scope, '/erp/open-items/' + scope, '/' + scope]) await keep(path + '/' + ids[who].id);
  }
  for (const account of ['cash', 'bank']) await keep('/erp/ledgers/accounts/' + ids[account].id);
  await keep('/products/' + jerry.id);
  for (const material of [granules, own]) { await keep('/materials/' + material.id); await keep(`/materials/${material.id}/movements`); }
  month.kinds = {};
  for (const { kind } of (await native('/erp/transactions?pageSize=100')).data) month.kinds[kind] ??= await native('/erp/transactions?kind=' + kind);
  for (const list of Object.values(month.kinds)) for (const row of list.data) await keep('/erp/transactions/' + row.id);
  for (const row of month['/sales/invoices'].data) await keep('/sales/invoices/' + row.id);
  month.ids = { ...ids, granules, own, jerry };
  writeFileSync(join(process.env.BP_API_DIR ?? process.cwd(), '../mobile/test/support/month.json'), JSON.stringify(month));
}));
