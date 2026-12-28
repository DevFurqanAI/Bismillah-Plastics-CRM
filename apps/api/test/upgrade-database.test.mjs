// DB-01, DB-02, FIN-05: upgrades a populated database from before the unit
// cutover, then keeps trading on it. Needs a cluster it can create databases
// in, so it runs only under scripts/isolated-db-tests.mjs.
import test from 'node:test';
import assert from 'node:assert/strict';
import pg from 'pg';
import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { cpSync, mkdirSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createDatabaseClient } from '../dist/database/database.service.js';
import { hashPassword } from '../dist/auth/password.js';
import { SalesService } from '../dist/sales/sales.service.js';
import { ErpService } from '../dist/erp/erp.service.js';
import { ReturnsService } from '../dist/erp/returns.service.js';
import { ReportsController } from '../dist/erp/reports.controller.js';
import { today } from './live-harness.mjs';

const { BP_API_DIR: api, BP_TEST_CLUSTER_PORT: port } = process.env;
test('a populated legacy database upgrades intact and stays correct in use', { skip: !port && 'run through npm run test:db:isolated' }, async () => {
  // Not the application's client: its 2 second limit is for queries, and copying
  // a database can take longer while the other clusters are busy.
  const admin = new pg.Client({ connectionString: `postgresql://bp_test:local@127.0.0.1:${port}/bp_crm_auth_test` });
  await admin.connect();
  await admin.query('CREATE DATABASE bp_crm_upgrade_test');
  await admin.end();
  const url = `postgresql://bp_test:local@127.0.0.1:${port}/bp_crm_upgrade_test?schema=public`;
  const all = readdirSync(join(api, 'prisma/migrations')).filter(name => /^\d/.test(name)).sort();
  // The schema stays inside the repository; only the migration history differs.
  const migrate = upTo => {
    const path = join(process.cwd(), 'migrations-' + upTo);
    mkdirSync(path);
    for (const name of [...all.slice(0, upTo), 'migration_lock.toml']) cpSync(join(api, 'prisma/migrations', name), join(path, name), { recursive: true });
    const config = join(process.cwd(), `upgrade-${upTo}.config.mjs`);
    writeFileSync(config, `export default ${JSON.stringify({ schema: join(api, 'prisma/schema.prisma'), migrations: { path }, datasource: { url } })};`);
    const result = spawnSync(process.execPath, [join(api, '../../node_modules/prisma/build/index.js'), 'migrate', 'deploy', '--config', config], { cwd: api, encoding: 'utf8' });
    assert.equal(result.status, 0, result.stdout + result.stderr);
  };
  const cutover = all.indexOf('20261227000000_simple_quantities');
  assert.ok(cutover > 0);
  migrate(cutover);
  const db = createDatabaseClient(url);
  try {
    const [user, customer, supplier, product, invoice, receipt] = Array.from({ length: 6 }, randomUUID);
    const run = sql => db.$executeRawUnsafe(sql);
    // Two bundles of six sold at 600 a bundle, from ten bundles in stock.
    await run(`INSERT INTO app_users (id,email,display_name,password_hash,role) VALUES ('${user}','legacy@example.invalid','Legacy','${await hashPassword('a legacy long passphrase')}','OWNER')`);
    await run(`INSERT INTO auth_sessions (id,user_id,token_hash,expires_at,mfa_verified_at) VALUES ('${randomUUID()}','${user}','${'a'.repeat(64)}',now()+interval '1 hour',now())`);
    await run(`INSERT INTO recovery_codes (user_id,code_hash) VALUES ('${user}','${'b'.repeat(64)}')`);
    await run(`INSERT INTO customers (id,code,name) VALUES ('${customer}','C1','Old customer')`);
    await run(`INSERT INTO suppliers (id,code,name) VALUES ('${supplier}','S1','Old supplier')`);
    await run(`INSERT INTO products (id,code,name,material,cans_per_bundle,piecework_rate) VALUES ('${product}','P1','Old can','HDPE',6,1)`);
    await run(`INSERT INTO customer_prices (customer_id,product_id,rate,updated_at) VALUES ('${customer}','${product}',600,now())`);
    await run(`INSERT INTO finished_stock (product_id,bundles,cans_per_bundle) VALUES ('${product}',8,6)`);
    await run(`INSERT INTO sale_invoices (id,request_id,customer_id,customer_code,customer_name,date,total,received,actor_id) VALUES ('${invoice}','${randomUUID()}','${customer}','C1','Old customer','2026-06-02',1200,500,'${user}')`);
    await run(`INSERT INTO sale_lines (id,invoice_id,product_id,product_code,product_name,cans_per_bundle,bundles,rate,total) VALUES ('${randomUUID()}','${invoice}','${product}','P1','Old can',6,2,600,1200)`);
    await run(`INSERT INTO sale_receipts (id,request_id,invoice_id,date,amount,method,actor_id) VALUES ('${receipt}','${randomUUID()}','${invoice}','2026-06-03',500,'CASH','${user}')`);
    await run(`INSERT INTO stock_movements (id,product_id,request_id,date,kind,bundles,cans_per_bundle,actor_id) VALUES ('${randomUUID()}','${product}','${randomUUID()}','2026-06-01','OPENING',10,6,'${user}')`);
    await run(`INSERT INTO stock_movements (id,product_id,invoice_id,date,kind,bundles,cans_per_bundle,actor_id) VALUES ('${randomUUID()}','${product}','${invoice}','2026-06-02','SALE',-2,6,'${user}')`);

    // Then records as version 1.1 kept them: a general payment, an opening
    // balance, a part-paid bill and damage, none of them allocated or costed.
    const release = all.indexOf('20261227080000_transaction_kinds');
    assert.ok(release > cutover);
    migrate(release);
    const [bank, payment, opening, bill, billPayment, damage] = Array.from({ length: 6 }, randomUUID);
    await run(`INSERT INTO payment_accounts (id,name,kind,opening_date,opening_balance,actor_id) VALUES ('${bank}','Bank','BANK','2026-06-01',5000,'${user}')`);
    const entry = (id, kind, amount, columns, values) => run(`INSERT INTO business_transactions (id,kind,state,date,amount,actor_id,posted_at,posted_by,${columns}) VALUES ('${id}','${kind}','POSTED','2026-06-05',${amount},'${user}',now(),'${user}',${values})`);
    await entry(payment, 'CUSTOMER_PAYMENT', 300, 'customer_id,party_name,incoming_id', `'${customer}','Old customer','${bank}'`);
    await entry(opening, 'SUPPLIER_OPENING', 150, 'supplier_id,party_name', `'${supplier}','Old supplier'`);
    await entry(bill, 'PURCHASE', 90, 'supplier_id,party_name,subtotal', `'${supplier}','Old supplier',90`);
    await entry(billPayment, 'SUPPLIER_PAYMENT', 40, 'supplier_id,party_name,outgoing_id,bill_id', `'${supplier}','Old supplier','${bank}','${bill}'`);
    await entry(damage, 'DAMAGE', 0, 'notes', `'Crushed'`);
    for (const [id, quantity, total, kind] of [[bill, 3, 90, 'PURCHASE'], [damage, -2, 0, 'DAMAGE']]) {
      await run(`INSERT INTO business_lines (id,transaction_id,product_id,product_name,quantity,rate,total) VALUES ('${randomUUID()}','${id}','${product}','Old can',${quantity},${total / 3},${total})`);
      await run(`INSERT INTO stock_movements (id,product_id,transaction_id,date,kind,quantity,actor_id) VALUES ('${randomUUID()}','${product}','${id}','2026-06-05','${kind}',${quantity},'${user}')`);
    }
    await run(`UPDATE finished_stock SET quantity = quantity + 1`);
    // Another product, made when nobody recorded what it was made from.
    const [basket, made] = [randomUUID(), randomUUID()];
    await run(`INSERT INTO products (id,name) VALUES ('${basket}','Old basket')`);
    await entry(made, 'PRODUCTION', 0, 'notes', `''`);
    await run(`INSERT INTO business_lines (id,transaction_id,product_id,product_name,quantity,rate,total) VALUES ('${randomUUID()}','${made}','${basket}','Old basket',4,0,0)`);
    await run(`INSERT INTO stock_movements (id,product_id,transaction_id,date,kind,quantity,actor_id) VALUES ('${randomUUID()}','${basket}','${made}','2026-06-05','PRODUCTION',4,'${user}')`);
    await run(`INSERT INTO finished_stock (product_id,quantity) VALUES ('${basket}',4)`);
    const ledgers = () => db.$queryRawUnsafe(`SELECT 'p' v, coalesce(customer_id,supplier_id)::text k, sum(amount)::text a FROM party_entries GROUP BY 2 UNION ALL SELECT 'a', account_id::text, sum(amount)::text FROM account_entries GROUP BY 2 ORDER BY 1,2`);
    const booked = await ledgers();

    migrate(all.length);
    assert.deepEqual(await ledgers(), booked, 'every balance is what it was');

    assert.deepEqual([await db.authSession.count(), await db.recoveryCode.count(), await db.supplier.count()], [1, 1, 1]);
    assert.equal((await db.appUser.findFirst()).mustChangePassword, false, 'existing people keep their access');
    const price = await db.customerPrice.findFirst();
    assert.deepEqual([price.rate, Number(price.legacyBundleRate)], [null, 600], 'a bundle rate is never reused as a unit rate');

    const service = { requireClient: () => db }, sales = new SalesService(service), erp = new ErpService(service), reports = new ReportsController(service);
    const stock = async () => (await db.finishedStock.findUnique({ where: { productId: product } })).quantity;
    const { data: old } = await sales.invoice(invoice);
    assert.deepEqual([old.lines[0].quantity, old.lines[0].cansPerBundle, old.lines[0].units], [2, 6, 12]);
    assert.deepEqual([Number(old.lines[0].rate), Number(old.total), old.outstanding, old.effectiveStatus], [600, 1200, '700.00', 'PARTIALLY_PAID']);
    assert.equal(await stock(), 49);
    assert.deepEqual([old.issuedAs, old.returnStatus, old.acceptsReturn, Number(old.credited)], [null, 'NONE', false, 0], 'details at issue were never kept, and none are made up');
    const get = async id => (await erp.get(id)).data;
    const [oldPayment, oldOpening, oldBill, oldDamage] = [await get(payment), await get(opening), await get(bill), await get(damage)];
    assert.deepEqual([oldPayment.available, oldPayment.allocations, oldPayment.issuedAs], ['300.00', [], null], 'an old payment stays unallocated');
    assert.deepEqual([oldOpening.outstanding, oldBill.outstanding, oldBill.returnStatus], ['150.00', '50.00', 'NONE']);
    assert.equal(oldDamage.lines[0].unitCost, null);
    const june = (await reports.summary({ from: '2026-06-05', to: '2026-06-05' })).data.financial;
    assert.deepEqual([june.inventoryLoss, june.uncostedLosses, june.net], [null, 1, null], 'old damage has an unknown loss, not a zero one');

    // The old payment can be matched to the old invoice now, and freed again.
    const { data: matched } = await erp.allocate({ requestId: randomUUID(), sourceId: payment, items: [{ invoiceId: invoice, amount: '300' }] }, user);
    assert.equal((await sales.invoice(invoice)).data.outstanding, '400.00');
    await erp.release(matched.allocations[0].id, { requestId: randomUUID(), notes: 'Undo' }, user);
    await assert.rejects(new ReturnsService(service).sale(invoice, { requestId: randomUUID(), date: today, notes: 'Back', reference: '', refund: '0.00',
      lines: [{ lineId: old.lines[0].id, quantity: 1, damagedQuantity: 0 }] }, user), error => error.code === 'LEGACY_LINE');
    const { data: returned } = await new ReturnsService(service).purchase(bill, { requestId: randomUUID(), date: today, notes: 'Back', reference: '', refund: '0.00',
      lines: [{ lineId: oldBill.lines[0].id, quantity: 1 }] }, user);
    assert.deepEqual([Number(returned.amount), (await get(bill)).outstanding], [30, '20.00']);
    await erp.reverse(returned.id, { requestId: randomUUID(), date: today, notes: 'Undo' }, user);
    const past = async to => (await reports.summary({ to })).data;
    assert.equal(Number((await past('2026-06-01')).stock.quantity), 60, 'stock before the sale, in units');
    assert.equal(Number((await past('2026-06-02')).stock.quantity), 48);

    // FIN-05: the old receipt names no account. It counts for the customer, is
    // absent from every account, and can still be reversed so that the invoice
    // can be, without inventing an account movement.
    const cash = await db.paymentAccount.create({ data: { name: 'Cash', kind: 'CASH', openingDate: new Date('2026-07-01'), openingBalance: 100, actorId: user } });
    const undo = () => ({ requestId: randomUUID(), date: today, notes: 'Correction' });
    const balance = async (scope, id) => Number((await erp.ledger(scope, id, { page: 1, pageSize: 20 })).balance);
    assert.deepEqual([await balance('customers', customer), await balance('accounts', cash.id)], [400, 100]);
    await assert.rejects(sales.cancel(invoice, undo(), user), error => error.code === 'PAYMENTS_EXIST');
    const undone = await sales.reverseReceipt(receipt, undo(), user);
    assert.equal(undone.data.accountId, null);
    assert.deepEqual([await balance('customers', customer), await balance('accounts', cash.id)], [900, 100]);

    const { data: reversal } = await sales.cancel(invoice, undo(), user);
    assert.deepEqual([reversal.lines[0].quantity, reversal.lines[0].units, Number(reversal.total)], [-2, -12, 1200]);
    assert.equal(await stock(), 61, 'twelve units came back, not two');
    assert.equal(await balance('customers', customer), -300, 'only the general payment is left, as credit');
    const { data: movements } = await sales.movements(product, { page: 1, pageSize: 20 });
    assert.deepEqual(movements.map(row => row.units).filter(units => Math.abs(units) > 3), [12, -12, 60]);
    const { data: now } = await reports.summary({});
    assert.deepEqual([Number(now.stock.quantity), now.positions.invoiceCount, Number(now.positions.receivable), Number(now.positions.customerUnallocated)], [65, 0, 0, 300]);

    // Production from before materials is kept, readable and reversible, and its
    // product can be classified once although it has history.
    assert.deepEqual([(await get(made)).supplies, (await db.product.findUnique({ where: { id: basket } })).variant, await db.material.count()], [[], null, 0]);
    await db.product.update({ where: { id: basket }, data: { variant: 'PURE' } });
    await assert.rejects(db.product.update({ where: { id: basket }, data: { variant: 'RECYCLED' } }), /product_variant_is_fixed|history/);
    await erp.reverse(made, undo(), user);
    assert.equal((await db.finishedStock.findUnique({ where: { productId: basket } })).quantity, 0);

    // The rules added as NOT VALID also hold for this history.
    for (const { table, name } of await db.$queryRaw`SELECT conrelid::regclass::text AS table, conname AS name FROM pg_constraint WHERE NOT convalidated`) {
      await run(`ALTER TABLE ${table} VALIDATE CONSTRAINT ${name}`);
    }
  } finally { await db.$disconnect(); }
});
