// Shared setup for live HTTP tests: a real server, real PostgreSQL and signed-in
// users on both transports. Refuses to run anywhere except an empty, loopback
// bp_crm_auth_test database, and empties that database again afterwards.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { parseEnv } from 'node:util';
import { z } from 'zod';
import { createApp } from '../dist/app.js';
import { assertLocalDatabase } from '../dist/auth/bootstrap.js';
import { totpAt } from '../dist/auth/mfa-crypto.js';
import { hashPassword } from '../dist/auth/password.js';
import { businessDateAt } from '../dist/common/utils/business-date.js';
import { createDatabaseClient } from '../dist/database/database.service.js';
import { installTestKey } from './mfa-helper.mjs';

export const today = businessDateAt(new Date());
export const daysAgo = n => new Date(Date.parse(today + 'T00:00:00Z') - n * 86400000).toISOString().slice(0, 10);
export const password = 'live-harness only passphrase';
export const browser = { Origin: 'http://127.0.0.1:5173', 'X-BP-Request': '1', 'X-BP-Features': 'settlement,materials' };
export const native = { 'X-BP-Client': 'native', 'X-BP-Features': 'settlement,materials' };
/// What phone apps released before 1.2 send.
export const releasedApp = { 'X-BP-Client': 'native' };

const published = JSON.parse(readFileSync(new URL('../../../openapi-v1.json', import.meta.url), 'utf8'));
const routes = Object.entries(published.paths).flatMap(([path, methods]) => Object.entries(methods).map(([method, operation]) => ({ path, method, operation,
  fixed: !path.includes('{'), matches: new RegExp('^' + path.replaceAll(/\{[^}]+\}/g, '[^/]+') + '$') })))
  .sort((a, b) => a.path.split('{').length - b.path.split('{').length);
const validators = new Map();
/// Operations whose real replies have been checked, as `method path status`.
export const checked = new Set();
/// Holds a real reply to the published contract. Undocumented fields fail too:
/// the document promises clients may see new ones, but we must notice.
function checkContract(method, url, status, body) {
  const path = '/api/v1' + url.split('?')[0], route = routes.find(r => r.method === method.toLowerCase() && r.matches.test(path));
  if (!route) return;
  const key = `${route.method} ${route.path} ${status}`, response = route.operation.responses[status];
  assert.ok(response, 'undocumented status: ' + key);
  const schema = response.content?.['application/json']?.schema;
  if (!schema) assert.equal(body, undefined, 'undocumented body: ' + key);
  else {
    if (!validators.has(key)) validators.set(key, z.fromJSONSchema(JSON.parse(JSON.stringify(schema), (_k, value) =>
      value && typeof value === 'object' && value.type === 'object' && value.properties && !('additionalProperties' in value) ? { ...value, additionalProperties: false } : value)));
    const result = validators.get(key).safeParse(body);
    assert.ok(result.success, `${key} breaks the published contract: ${JSON.stringify(result.error?.issues ?? "").slice(0, 1500)}`);
  }
  checked.add(key);
}

export async function withLive(run) {
  const url = parseEnv(readFileSync('.env.auth-test', 'utf8')).DATABASE_URL;
  assertLocalDatabase(url, 'bp_crm_auth_test');
  const db = createDatabaseClient(url);
  const oldUrl = process.env.DATABASE_URL, restoreKey = installTestKey();
  let app, clean = false;
  try {
    for (const model of ['appUser', 'product', 'customer', 'supplier', 'saleInvoice', 'businessTransaction', 'paymentAccount']) {
      assert.equal(await db[model].count(), 0, 'Dedicated test database must be empty: ' + model);
    }
    clean = true;
    process.env.DATABASE_URL = url;
    app = await createApp();
    await app.listen(0, '127.0.0.1');
    const base = await app.getUrl() + '/api/v1';
    const passwordHash = await hashPassword(password);
    const user = (role = 'OWNER', extra = {}) => db.appUser.create({ data: {
      email: randomUUID() + '@example.invalid', displayName: 'Live ' + role, role, passwordHash, ...extra } });
    const send = async (path, { method = 'GET', headers = {}, body } = {}) => {
      const response = await fetch(base + path, {
        method, headers: { ...(body === undefined ? {} : { 'Content-Type': 'application/json' }), ...headers },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
      const text = await response.clone().text();
      if (method !== 'OPTIONS') checkContract(method, path, response.status, text ? JSON.parse(text) : undefined);
      return response;
    };
    const secrets = new Map();
    async function signIn(account, transport = 'web', secret = password) {
      const headers = transport === 'web' ? browser : native;
      const login = await send('/auth/login', { method: 'POST', headers, body: { email: account.email, password: secret } });
      const challenge = await login.json();
      assert.equal(login.status, 200, JSON.stringify(challenge));
      if (challenge.setupKey) secrets.set(account.id, challenge.setupKey);
      // Lets one test sign in repeatedly without waiting out the replay window.
      await db.appUser.updateMany({ where: { id: account.id, mfaSecret: { not: null } }, data: { mfaLastStep: 0n } });
      const response = await send('/auth/mfa/verify', { method: 'POST', headers, body: {
        challenge: challenge.challenge, code: code(account) } });
      const body = await response.json();
      assert.equal(response.status, 200, JSON.stringify(body));
      return transport === 'web' ? { ...browser, Cookie: response.headers.get('set-cookie').split(';')[0] }
        : { ...native, Authorization: 'Bearer ' + body.token };
    }
    const code = account => totpAt(secrets.get(account.id), BigInt(Math.floor(Date.now() / 30000)));
    /// Calls with a fixed credential and asserts the status, returning the body.
    const as = headers => async (path, { method = 'GET', body, status = method === 'POST' ? 201 : 200 } = {}) => {
      const response = await send(path, { method, headers, body });
      const text = await response.text();
      const json = text ? JSON.parse(text) : undefined;
      assert.equal(response.status, status, `${method} ${path}: ${text}`);
      return json;
    };
    await run({ db, base, url, user, send, signIn, as, code });
  } finally {
    await app?.close();
    if (oldUrl === undefined) delete process.env.DATABASE_URL; else process.env.DATABASE_URL = oldUrl;
    restoreKey();
    try {
      if (clean) {
        const tables = await db.$queryRaw`SELECT tablename FROM pg_tables WHERE schemaname = 'public' AND tablename <> '_prisma_migrations'`;
        await db.$executeRawUnsafe('TRUNCATE ' + tables.map(row => `"${row.tablename}"`).join(',') + ' RESTART IDENTITY CASCADE');
      }
    } finally { await db.$disconnect(); }
  }
}

/// Business actions in the shape the clients send them.
export function actions(call) {
  const post = (path, body, status) => call(path, { method: 'POST', body, status }).then(result => result.data ?? result);
  const key = () => ({ requestId: randomUUID() });
  return {
    post,
    account: (kind = 'CASH', openingBalance = '0', openingDate = daysAgo(60)) =>
      post('/erp/registers/accounts', { ...key(), name: kind + ' ' + randomUUID().slice(0, 6), kind, openingBalance, openingDate }),
    product: (input = {}) => post('/products', { name: 'Product ' + randomUUID().slice(0, 6), ...input }),
    material: (classification = 'PURE_DANA', input = {}) => post('/materials', { ...key(), name: classification + ' ' + randomUUID().slice(0, 6), classification, unit: 'KG', ...input }),
    materialOpening: (materialId, quantity, date = daysAgo(30), status) => post('/materials/opening', { ...key(), materialId, quantity, date }, status),
    customer: () => post('/customers', { name: 'Customer ' + randomUUID().slice(0, 6) }),
    supplier: () => post('/suppliers', { name: 'Supplier ' + randomUUID().slice(0, 6) }),
    category: () => post('/erp/registers/expense-categories', { name: 'Category ' + randomUUID().slice(0, 6) }),
    opening: (productId, quantity, date = daysAgo(30)) => post('/finished-stock/opening', { ...key(), productId, quantity, date }),
    invoice: (customerId, lines, extra = {}, status) => post('/sales/invoices', { ...key(), date: today, customerId, lines, ...extra }, status),
    receipt: (invoiceId, amount, accountId, extra = {}, status) =>
      post('/sales/receipts', { ...key(), date: today, invoiceId, amount, accountId, ...extra }, status),
    cancel: (id, extra = {}, status) => post(`/sales/invoices/${id}/cancel`, { ...key(), date: today, notes: 'Test', ...extra }, status),
    transaction: (kind, input, status) => post('/erp/transactions', { ...key(), date: today, kind, ...input }, status),
    reverse: (id, extra = {}, status) => post(`/erp/transactions/${id}/reverse`, { ...key(), date: today, notes: 'Test', ...extra }, status),
    summary: (query = '') => call('/erp/reports/summary' + query).then(result => result.data),
  };
}
