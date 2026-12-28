// API-02: every documented operation answers with exactly what is published.
import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { actions, browser, checked, native, password, today, withLive } from './live-harness.mjs';

test('API-02: real replies from every operation match the published contract', () => withLive(async live => {
  const admin = await live.user('SUPER_ADMIN'), call = live.as(await live.signIn(admin, 'native')), act = actions(call);
  await live.signIn(admin); // the browser variant of sign-in
  const patch = (path, body, status) => call(path, { method: 'PATCH', body, status });
  const cash = await act.account('CASH', '1000'), bank = await act.account('BANK'), category = await act.category();
  const customer = await act.customer(), supplier = await act.supplier(), product = await act.product({ variant: 'PURE', costPrice: '1.5', lowStockThreshold: 50 });
  const unknownCost = await act.product();
  const employee = await act.post('/erp/registers/employees', { name: 'Worker', joiningDate: today });
  await act.opening(product.id, 20); await act.opening(unknownCost.id, 5);
  const line = [{ productId: product.id, quantity: 2, rate: '10.25' }, { productId: unknownCost.id, quantity: 1, rate: '7' }];
  const draft = await act.invoice(customer.id, line, { draft: true, discount: '1' });
  await act.post(`/sales/invoices/${draft.id}/issue`, { requestId: randomUUID(), paid: '5', accountId: cash.id });
  const sale = await act.invoice(customer.id, line), receipt = await act.receipt(sale.id, '3', bank.id);
  await act.post(`/sales/receipts/${receipt.id}/reverse`, { requestId: randomUUID(), date: today, notes: 'Undo' });
  await act.cancel(sale.id);
  const dana = await act.material('PURE_DANA', { lowStockThreshold: '5000' }), scrap = await act.material('SCRAP'), own = await act.material('RECYCLED_DANA_INTERNAL'), blue = await act.material('COLOUR', { unit: 'BAG' });
  await act.materialOpening(scrap.id, '10.125'); await act.materialOpening(blue.id, '2.5');
  const goods = [{ materialId: dana.id, quantity: '20.5', rate: '10.25' }, { categoryId: category.id, description: 'Freight', amount: '7' }];
  const bill = await act.transaction('PURCHASE', { supplierId: supplier.id, lines: goods, draft: true });
  await act.post(`/erp/transactions/${bill.id}/receive`, { requestId: randomUUID(), paid: '5', accountId: cash.id });
  const made = await act.transaction('PRODUCTION', { productId: product.id, quantity: 4, employeeId: employee.id, materials: [{ materialId: dana.id, quantity: '1.25' }, { materialId: blue.id, quantity: '0.5', basis: 'MEASURED' }] });
  await act.reverse(made.id);
  await act.transaction('RECYCLING', { scrapId: scrap.id, scrapQuantity: '4', danaId: own.id, danaQuantity: '3.75' });
  await act.transaction('MATERIAL_ADJUSTMENT', { materialId: scrap.id, quantity: '-0.125', notes: 'Weighed' });
  await act.transaction('MATERIAL_DAMAGE', { materialId: scrap.id, quantity: '1', notes: 'Wet' });
  await act.transaction('MATERIAL_COUNT', { materialId: scrap.id, countedQuantity: '5' });
  await act.transaction('EXPENSE', { categoryId: category.id, amount: '2', accountId: cash.id, notes: 'Tape' });
  await act.transaction('TRANSFER', { amount: '2', accountId: cash.id, destinationId: bank.id });
  // Returns, refunds, allocations and openings, with every optional part filled in.
  const paid = await act.invoice(customer.id, line, { received: '27.50', accountId: cash.id }), received = await call('/erp/transactions/' + bill.id);
  const returns = [['/sales/invoices/' + paid.id, paid.lines[0].id], ['/erp/transactions/' + bill.id, received.data.supplies[0].id]];
  for (const [i, [path, lineId]] of returns.entries()) await call(path + '/return-quote', { method: 'POST', status: 200, body: { lines: [{ lineId, quantity: i ? '1.5' : 1 }] } });
  const back = await act.post(returns[0][0] + '/returns', { requestId: randomUUID(), date: today, notes: 'Back', refund: '2', accountId: cash.id, lines: [{ lineId: returns[0][1], quantity: 1, damagedQuantity: 1 }] });
  await act.post(returns[1][0] + '/returns', { requestId: randomUUID(), date: today, notes: 'Back', lines: [{ lineId: returns[1][1], quantity: '1.5' }] });
  const matched = await act.post('/erp/allocations', { requestId: randomUUID(), sourceId: back.id, items: [{ invoiceId: draft.id, amount: '1' }] });
  await act.post(`/erp/allocations/${matched.allocations[0].id}/release`, { requestId: randomUUID(), notes: 'Undo' });
  await act.transaction('CUSTOMER_REFUND', { sourceId: back.id, amount: '1', accountId: cash.id });
  await act.transaction('CUSTOMER_OPENING_CREDIT', { customerId: customer.id, amount: '3' });
  await act.transaction('SUPPLIER_OPENING_ADVANCE', { supplierId: supplier.id, amount: '3' });
  await act.transaction('ACCOUNT_OPENING_CORRECTION', { accountId: bank.id, amount: '3', direction: 'INCREASE', notes: 'Statement' });
  await act.transaction('DAMAGE', { productId: product.id, quantity: 1, notes: 'Cracked' });
  const uncosted = await act.product(); await act.opening(uncosted.id, 2);
  const crushed = await act.transaction('DAMAGE', { productId: uncosted.id, quantity: 1, notes: 'Crushed' });
  await act.post(`/erp/transactions/${crushed.id}/cost-corrections`, { requestId: randomUUID(), unitCost: '5', notes: 'Old bill' });
  await call('/sales/invoices/' + paid.id); await call('/erp/transactions/' + back.id);
  for (const side of ['documents', 'credits']) await call(`/erp/open-items/customers/${customer.id}?side=${side}`);

  await call('/sales/prices', { method: 'PUT', body: { customerId: customer.id, productId: product.id, rate: '9', expectedRevision: 0 } });

  for (const [path, { id }] of [['products', product], ['customers', customer], ['suppliers', supplier]]) {
    const { data } = await call(`/${path}/${id}`);
    await patch(`/${path}/${id}`, { name: data.name, revision: data.revision });
    await patch(`/${path}/${id}/status`, { isActive: true, revision: data.revision + 1 });
    await patch(`/${path}/${id}/status`, { isActive: true, revision: 1 }, 409);
    await call('/' + path);
  }
  await patch('/materials/' + own.id, { name: 'Own dana', classification: 'RECYCLED_DANA_INTERNAL', unit: 'KG', revision: 1 });
  await patch(`/materials/${own.id}/status`, { isActive: false, revision: 2 });
  await patch('/erp/registers/accounts/' + bank.id, { name: 'Renamed', revision: 1 });
  await patch('/erp/registers/employees/' + employee.id, { name: 'Worker', joiningDate: today, revision: 1 });
  await patch('/erp/registers/expense-categories/' + category.id, { name: 'Renamed', revision: 1 });
  await patch('/erp/settings', { name: 'Test Plastics', revision: 0 });
  for (const path of ['/erp/settings', '/erp/registers/accounts', '/erp/registers/employees', '/erp/registers/expense-categories', '/erp/registers/accounts/' + cash.id,
    '/erp/registers/employees/' + employee.id, '/erp/registers/expense-categories/' + category.id, '/erp/users', '/erp/audit', '/erp/transactions', '/erp/transactions/' + bill.id,
    '/erp/requests/' + randomUUID(), '/erp/reports/summary', '/sales/invoices', '/sales/invoices/' + sale.id, '/sales/receipts', '/sales/receipts/' + receipt.id,
    '/sales/ledger/' + customer.id, `/sales/prices/${customer.id}`, `/sales/prices/${customer.id}/${product.id}`, `/sales/prices/${supplier.id}/${product.id}`,
    '/materials', '/materials/report', '/materials/' + dana.id, `/materials/${dana.id}/movements`, '/finished-stock', `/finished-stock/${product.id}/movements`, '/access/me', '/access/users/summary', '/auth/me', '/auth/recovery', '/auth/sessions', '/health', '/health/ready',
    ...['customers/' + customer.id, 'suppliers/' + supplier.id, 'accounts/' + cash.id].map(path => '/erp/ledgers/' + path),
    ...['customer-sales', 'product-sales', 'supplier-purchases', 'product-production', 'employee-production', 'customer-balances', 'supplier-balances'].map(group => '/erp/reports/breakdown?group=' + group)]) await call(path);
  await call('/erp/requests/discard', { method: 'POST', status: 200, body: { requestId: randomUUID() } });
  await call('/products/' + randomUUID(), { status: 404 });
  await call('/products?bogus=1', { status: 400 });

  const other = await act.post('/erp/users', { email: 'second@example.invalid', displayName: 'Second', password: 'second long passphrase', role: 'OWNER' });
  await act.post(`/erp/users/${other.id}/password`, { password }, 200);
  await act.post(`/erp/users/${other.id}/authenticator/reset`, undefined, 200);
  await patch('/erp/users/' + other.id, { role: 'OWNER', isActive: true });

  await call('/auth/session/renew', { method: 'POST', status: 200 });
  const code = async () => { await live.db.appUser.update({ where: { id: admin.id }, data: { mfaLastStep: 0n } }); return live.code(admin); };
  await call('/auth/sessions', { method: 'DELETE', status: 204 });
  const codes = await call('/auth/recovery/generate', { method: 'POST', status: 200, body: { password, code: await code() } });
  const next = live.as({ ...native, Authorization: 'Bearer ' + codes.token });
  await live.signIn(admin);
  const { data: list } = await next('/auth/sessions');
  await next('/auth/sessions/' + list.find(row => !row.current).id, { method: 'DELETE', status: 204 });
  const open = async () => (await (await live.send('/auth/login', { method: 'POST', headers: browser, body: { email: admin.email, password } })).json()).challenge;
  await live.as(native)('/auth/logout', { method: 'POST', status: 204 });
  await live.as(browser)('/auth/mfa/cancel', { method: 'POST', status: 204, body: { challenge: await open() } });
  await next('/auth/password/change', { method: 'POST', status: 204, body: { password, nextPassword: 'the next long passphrase', code: await code() } });
  const { challenge } = await (await live.send('/auth/login', { method: 'POST', headers: { ...native }, body: { email: admin.email, password: 'the next long passphrase' } })).json();
  await live.as(native)('/auth/mfa/recover', { method: 'POST', status: 200, body: { challenge, code: codes.codes[0] } });

  const doc = JSON.parse(readFileSync(new URL('../../../openapi-v1.json', import.meta.url), 'utf8'));
  const wanted = Object.entries(doc.paths).flatMap(([path, methods]) => Object.entries(methods).map(([method, operation]) =>
    `${method} ${path} ${Object.keys(operation.responses).find(status => status.startsWith('2'))}`));
  assert.deepEqual(wanted.filter(key => !checked.has(key)), [], 'operations whose reply was never checked');
}));
