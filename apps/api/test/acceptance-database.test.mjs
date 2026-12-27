// The factory month in acceptance.mjs, entered through both kinds of session and
// finished on the real Flutter client, compared with the figures on paper.
import test from 'node:test';
import assert from 'node:assert/strict';
import { withLive } from './live-harness.mjs';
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
