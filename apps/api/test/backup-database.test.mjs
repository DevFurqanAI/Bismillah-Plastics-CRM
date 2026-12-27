// OPS-02: the backup and restore steps in docs/operations.md, on fictional data.
// Needs a cluster it can create databases in, so it runs only under
// scripts/isolated-db-tests.mjs.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { createApp } from '../dist/app.js';
import { createDatabaseClient } from '../dist/database/database.service.js';
import { actions, native, password, today, withLive } from './live-harness.mjs';

const { BP_TEST_CLUSTER_PORT: port, PG_BIN: bin } = process.env;
test('a restored backup holds the same books and lets the same people in', { skip: !port && 'run through npm run test:db:isolated' }, () => withLive(async live => {
  const user = await live.user(), call = live.as(await live.signIn(user, 'native')), act = actions(call);
  const cash = await act.account('CASH', '1000'), customer = await act.customer(), product = await act.product({ costPrice: '60' });
  await act.opening(product.id, 50);
  const sale = await act.invoice(customer.id, [{ productId: product.id, quantity: 5, rate: '100' }]);
  await act.receipt(sale.id, '200', cash.id);
  // A return that settles the rest and leaves credit, and a payment allocated by hand.
  await act.post(`/sales/invoices/${sale.id}/returns`, { requestId: crypto.randomUUID(), date: today, notes: 'Back', lines: [{ lineId: sale.lines[0].id, quantity: 4, damagedQuantity: 1 }] });
  const second = await act.invoice(customer.id, [{ productId: product.id, quantity: 1, rate: '100' }]);
  const payment = await act.transaction('CUSTOMER_PAYMENT', { customerId: customer.id, amount: '60', accountId: cash.id });
  await act.post('/erp/allocations', { requestId: crypto.randomUUID(), sourceId: payment.id, items: [{ invoiceId: second.id, amount: '60' }] });
  const before = await act.summary();

  const tool = (name, ...args) => {
    const result = spawnSync(join(bin, name), args, { encoding: 'utf8' });
    assert.equal(result.status, 0, name + ': ' + result.stderr);
  };
  const restoredUrl = live.url.replace('/bp_crm_auth_test', '/bp_crm_restore_test');
  const plain = url => url.replace('?schema=public', '');
  tool('pg_dump', '--format=custom', '--no-owner', '--file=drill.dump', plain(live.url));
  tool('createdb', '-h', '127.0.0.1', '-p', port, '-U', 'bp_test', 'bp_crm_restore_test');
  tool('pg_restore', '--exit-on-error', '--no-owner', '--dbname=' + plain(restoredUrl), 'drill.dump');

  const restored = createDatabaseClient(restoredUrl), oldUrl = process.env.DATABASE_URL;
  let app;
  try {
    const tables = (await live.db.$queryRaw`SELECT tablename FROM pg_tables WHERE schemaname = 'public' ORDER BY 1`).map(row => row.tablename);
    assert.ok(tables.length > 20);
    for (const table of tables) {
      const sql = `SELECT count(*)::int rows, md5(coalesce(string_agg(t::text, '|' ORDER BY t::text), '')) AS content FROM "${table}" t`;
      assert.deepEqual(await restored.$queryRawUnsafe(sql), await live.db.$queryRawUnsafe(sql), table);
    }
    process.env.DATABASE_URL = restoredUrl;
    app = await createApp();
    await app.listen(0, '127.0.0.1');
    const base = await app.getUrl() + '/api/v1';
    const send = async (path, body, token) => {
      const response = await fetch(base + path, { method: body ? 'POST' : 'GET', body: body && JSON.stringify(body),
        headers: { ...native, 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}) } });
      assert.ok(response.ok, path + ' ' + response.status);
      return response.json();
    };
    assert.equal((await fetch(base + '/health/ready')).status, 200);
    // Signing in with the enrolled authenticator needs the original MFA key.
    await restored.appUser.updateMany({ data: { mfaLastStep: 0n } });
    const { challenge, kind } = await send('/auth/login', { email: user.email, password });
    assert.equal(kind, 'verify');
    const { token } = await send('/auth/mfa/verify', { challenge, code: live.code(user) });
    assert.deepEqual((await send('/erp/reports/summary', undefined, token)).data, before);
    // Numbering carries on instead of colliding with restored documents.
    const next = await send('/sales/invoices', { requestId: crypto.randomUUID(), date: today, customerId: customer.id,
      lines: [{ productId: product.id, quantity: 1, rate: '100' }] }, token);
    assert.equal(next.data.number, second.number + 1);
  } finally {
    process.env.DATABASE_URL = oldUrl;
    await app?.close();
    await restored.$disconnect();
  }
}));
