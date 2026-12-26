import { test } from 'node:test';
import assert from 'node:assert/strict';
import { z } from 'zod';
import { createApp } from '../dist/app.js';
import { readEnvironment, readAllowedOrigins, readDatabaseUrl } from '../dist/config/environment.js';
import { databaseBudgets } from '../dist/database/database.service.js';
import { SchemaPipe } from '../dist/common/validation/schema.pipe.js';
import { paginationSchema, paginationOffset, paginated, single } from '../dist/common/pagination/pagination.js';
import { parseMoney, formatMoney } from '../dist/common/utils/money.js';
import { parseBusinessDate, businessDateAt } from '../dist/common/utils/business-date.js';
import { databaseError } from '../dist/common/http/api-error.js';

test('environment rejects invalid URL without reflecting secrets, and keeps loopback defaults', () => {
  const local = readEnvironment({});
  assert.equal(local.port, 4000);
  assert.equal(local.host, '127.0.0.1');
  assert.equal(local.secureCookie, false);
  assert.equal(local.cookieName, 'bp_dev_session');
  assert.deepEqual([...local.allowedOrigins], ['http://127.0.0.1:5173', 'http://127.0.0.1:4173']);
  assert.throws(() => readEnvironment({ DATABASE_URL: 'secret-invalid-url' }), { message: 'Invalid DATABASE_URL configuration' });
  assert.throws(() => readEnvironment({ NODE_ENV: 'staging' }), { message: 'Invalid NODE_ENV' });
});

test('production refuses to start on incomplete or unsafe configuration', () => {
  const db = 'postgresql://user:pass@db.example.com:5432/app?schema=public';
  const base = { NODE_ENV: 'production', DATABASE_URL: db, ALLOWED_ORIGINS: 'https://app.example.com' };
  // Every production value is explicit: nothing may fall back to a loopback
  // default, because silently trusting 127.0.0.1 in production is the bug this
  // configuration exists to prevent.
  assert.throws(() => readEnvironment({ NODE_ENV: 'production', ALLOWED_ORIGINS: 'https://app.example.com' }),
    { message: 'DATABASE_URL is required in production' });
  assert.throws(() => readEnvironment({ NODE_ENV: 'production', DATABASE_URL: db }),
    { message: 'ALLOWED_ORIGINS is required in production' });
  assert.throws(() => readEnvironment({ ...base, PORT: '70000' }), { message: 'Invalid PORT configuration' });
  assert.throws(() => readEnvironment({ ...base, PORT: 'eighty' }), { message: 'Invalid PORT configuration' });

  const production = readEnvironment(base);
  assert.equal(production.mode, 'production');
  assert.equal(production.host, '0.0.0.0');
  assert.equal(production.port, 4000);
  // A session cookie without Secure, served over the internet, is a credential
  // anyone on the path can read.
  assert.equal(production.secureCookie, true);
  assert.notEqual(production.cookieName, 'bp_dev_session');
  assert.deepEqual([...production.allowedOrigins], ['https://app.example.com']);
  assert.equal(readEnvironment({ ...base, HOST: '127.0.0.1', PORT: '8080' }).port, 8080);
});

test('allowed origins reject wildcards, plaintext and anything that is not a bare origin', () => {
  assert.deepEqual([...readAllowedOrigins('https://a.example.com, https://b.example.com')],
    ['https://a.example.com', 'https://b.example.com']);
  // A trailing path can never equal an Origin header, so it would lock the
  // client out rather than admit it: reject it instead of accepting it quietly.
  for (const value of ['*', 'https://app.example.com/app', 'http://app.example.com', 'app.example.com', '', '   ', 'https://app.example.com?x=1']) {
    assert.throws(() => readAllowedOrigins(value), /ALLOWED_ORIGINS|Invalid ALLOWED_ORIGINS/);
  }
});
test('strict schema rejects extra fields, wrong types and blank values', () => {
  const pipe = new SchemaPipe(z.strictObject({ name: z.string().trim().min(1) }));
  assert.deepEqual(pipe.transform({ name: '  Test  ' }), { name: 'Test' });
  for (const value of [{name:''}, {name:4}, {name:'ok', extra:true}, null]) {
    assert.throws(() => pipe.transform(value), error => error.code === 'VALIDATION_ERROR' && error.getStatus() === 400);
  }
});
test('pagination defaults, boundaries and response contract', () => {
  const pipe = new SchemaPipe(paginationSchema);
  assert.deepEqual(pipe.transform({}), {page:1,pageSize:20});
  const paging = pipe.transform({page:'2',pageSize:'10'});
  assert.deepEqual(paginationOffset(paging), {skip:10,take:10});
  assert.deepEqual(paginated([], paging, 21).meta, {page:2,pageSize:10,total:21,totalPages:3});
  assert.deepEqual(single(1), {data:1});
  for (const page of ['0','-1','1.5','1e2','', ['1','2']]) assert.throws(() => pipe.transform({page}));
  assert.throws(() => pipe.transform({pageSize:'101'}));
});
test('exact PKR minor units and numeric bounds', () => {
  assert.equal(formatMoney(parseMoney('0.10') + parseMoney('0.20')), '0.30');
  assert.equal(formatMoney(parseMoney('-1234567890.12')), '-1234567890.12');
  assert.equal(formatMoney(parseMoney('999999999999.99')), '999999999999.99');
  for (const amount of ['1.001','1e2',' 1','1000000000000','NaN',1]) assert.throws(() => parseMoney(amount));
  assert.throws(() => formatMoney(100000000000000n));
});
test('business dates use Karachi rollover and reject impossible dates', () => {
  assert.equal(parseBusinessDate('2028-02-29'), '2028-02-29');
  assert.throws(() => parseBusinessDate('2026-02-29'));
  assert.equal(businessDateAt(new Date('2026-12-25T18:59:59Z')), '2026-12-25');
  assert.equal(businessDateAt(new Date('2026-12-25T19:00:00Z')), '2026-12-26');
});
test('known database errors map to safe HTTP statuses', () => {
  assert.equal(databaseError('P2002').getStatus(),409);
  assert.equal(databaseError('P2025').getStatus(),404);
  assert.equal(databaseError('P2024').getStatus(),503);
  assert.equal(databaseError('UNKNOWN'),undefined);
});
test('real HTTP request IDs, headers, CORS, sanitized 404 and OpenAPI', async () => {
  const original = process.env.DATABASE_URL;
  delete process.env.DATABASE_URL;
  let app;
  try {
    app = await createApp(); await app.listen(0,'127.0.0.1'); const base = await app.getUrl();
    const res = await fetch(base+'/api/v1/health',{headers:{Origin:'http://127.0.0.1:5173','X-Request-Id':'untrusted'}});
    assert.equal(res.status,200);
    const id = res.headers.get('x-request-id'); assert.match(id,/^[0-9a-f-]{36}$/);
    assert.equal(res.headers.get('x-content-type-options'),'nosniff');
    assert.equal(res.headers.get('x-powered-by'),null);
    assert.equal(res.headers.get('access-control-allow-origin'),'http://127.0.0.1:5173');
    const denied = await fetch(base+'/api/v1/health',{headers:{Origin:'https://example.invalid'}});
    assert.equal(denied.headers.get('access-control-allow-origin'),null);
    const missing = await fetch(base+'/api/v1/unknown?secret=do-not-reflect');
    assert.equal(missing.status,404);
    assert.notEqual(missing.headers.get('x-request-id'),id);
    assert.deepEqual(await missing.json(),{error:{code:'NOT_FOUND',message:'Resource not found.',requestId:missing.headers.get('x-request-id')}});
    const doc = await fetch(base+'/api/v1/docs-json'); assert.equal(doc.status,200);
    const body = await doc.json(); assert.ok(body.paths['/api/v1/health'].get);
  } finally { try { await app?.close(); } finally { if(original===undefined) delete process.env.DATABASE_URL; else process.env.DATABASE_URL=original; } }
});

test('a mis-encoded database password is rejected instead of silently misparsed', () => {
  const host = 'aws-1-ap-southeast-1.pooler.supabase.com:5432';
  // An unescaped '@' ends the credentials early, so this parses to host "01"
  // and database "20@aws-1-...". Every field is populated, so only the
  // database-name check can catch it.
  assert.throws(() => readDatabaseUrl({DATABASE_URL: `postgresql://postgres.ref:pass@01/20@${host}/postgres`}),
    /percent-encode reserved characters/);
  // A '/' with no '@' makes the URL unparseable outright, which the generic
  // check already rejects. Asserted so both failure shapes stay covered.
  assert.throws(() => readDatabaseUrl({DATABASE_URL: `postgresql://postgres.ref:a/b@${host}/postgres`}),
    /Invalid DATABASE_URL configuration/);
  // The same password, correctly encoded, is accepted.
  const encoded = `postgresql://postgres.ref:pass%4001%2F20@${host}/postgres`;
  assert.equal(readDatabaseUrl({DATABASE_URL: encoded}), encoded);
  // Query parameters are not part of the database name and must stay allowed.
  const local = 'postgresql://bp:secret@127.0.0.1:5432/bp_crm_dev?schema=public';
  assert.equal(readDatabaseUrl({DATABASE_URL: local}), local);
});

test('database budgets relax for a remote database and stay strict on loopback', () => {
  const local = databaseBudgets({});
  assert.equal(local.statementTimeoutMillis, 2000);
  assert.equal(local.connectionTimeoutMillis, 2000);
  // A managed database across a network can spend most of a 2s budget on the
  // round trip alone, so production starts higher.
  const remote = databaseBudgets({NODE_ENV: 'production'});
  assert.ok(remote.statementTimeoutMillis > local.statementTimeoutMillis);
  assert.ok(remote.connectionTimeoutMillis > local.connectionTimeoutMillis);
  assert.equal(databaseBudgets({DB_STATEMENT_TIMEOUT_MS: '7500'}).statementTimeoutMillis, 7500);
  for (const bad of ['0', '-1', '99', '120001', 'soon', '1.5']) {
    assert.throws(() => databaseBudgets({DB_STATEMENT_TIMEOUT_MS: bad}), /Invalid DB_STATEMENT_TIMEOUT_MS/);
  }
});
