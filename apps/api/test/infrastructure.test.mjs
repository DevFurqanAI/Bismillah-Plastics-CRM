import { test } from 'node:test';
import assert from 'node:assert/strict';
import { z } from 'zod';
import { createApp } from '../dist/app.js';
import { readEnvironment } from '../dist/config/environment.js';
import { SchemaPipe } from '../dist/common/validation/schema.pipe.js';
import { paginationSchema, paginationOffset, paginated, single } from '../dist/common/pagination/pagination.js';
import { parseMoney, formatMoney } from '../dist/common/utils/money.js';
import { parseBusinessDate, businessDateAt } from '../dist/common/utils/business-date.js';
import { databaseError } from '../dist/common/http/api-error.js';

test('environment rejects invalid URL and production mode without reflecting secrets', () => {
  assert.equal(readEnvironment({}).port, 4000);
  assert.throws(() => readEnvironment({ DATABASE_URL: 'secret-invalid-url' }), { message: 'Invalid DATABASE_URL configuration' });
  assert.throws(() => readEnvironment({ NODE_ENV: 'production' }), /not enabled/);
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
