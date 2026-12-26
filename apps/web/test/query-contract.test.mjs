import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { apiQuery, endpointQuery, listStatus, sortDirection } from '../src/app/query-contract.ts';
import { readListState } from '../src/app/list-state.ts';
import { queryString } from '../src/features/masters/master-model.ts';

// The frozen v1 contract, not a copy of it. Every list endpoint validates its
// query with a Zod strict object, so a parameter the server does not know is a
// 400 for the whole page. These tests fail when the web app and the published
// spec drift apart, in either direction.
const spec = JSON.parse(readFileSync(new URL('../../../openapi-v1.json', import.meta.url), 'utf8'));
const specQuery = path => {
  const operation = spec.paths[path]?.get;
  assert.ok(operation, `openapi-v1.json has no GET ${path}`);
  return new Set((operation.parameters ?? []).filter(p => p.in === 'query').map(p => p.name));
};

test('every declared query parameter is accepted by the endpoint it is sent to', () => {
  const checked = [];
  for (const [endpoint, {spec: path, keys}] of Object.entries(endpointQuery)) {
    const allowed = specQuery(path);
    for (const key of keys) {
      assert.ok(allowed.has(key), `${endpoint} declares "${key}", which ${path} rejects`);
    }
    checked.push(endpoint);
  }
  // Guards against a refactor that empties the table and passes vacuously.
  assert.equal(checked.length, 15);
});

test('master list paging sends only parameters the master endpoints accept', () => {
  const sent = [...new URLSearchParams(queryString({search:'x',status:'active',sort:'name',direction:'asc',page:2,pageSize:50})).keys()];
  const allowed = specQuery('/api/v1/products');
  for (const key of sent) assert.ok(allowed.has(key), `master list sends "${key}", which /products rejects`);
  for (const path of ['/api/v1/customers','/api/v1/suppliers']) {
    const other = specQuery(path);
    for (const key of sent) assert.ok(other.has(key), `master list sends "${key}", which ${path} rejects`);
  }
});

test('apiQuery drops empty values and refuses parameters the endpoint does not accept', () => {
  const built = new URLSearchParams(apiQuery('/erp/registers', {page:1, pageSize:20, search:'', status:'active'}));
  assert.deepEqual(Object.fromEntries(built), {page:'1', pageSize:'20', status:'active'});
  // 'direction' is real on /finished-stock and absent on /erp/registers: exactly
  // the mix-up that broke the register pages before.
  const filtered = new URLSearchParams(apiQuery('/erp/registers', {page:1, direction:'asc'}));
  assert.deepEqual(Object.fromEntries(filtered), {page:'1'});
  assert.ok(apiQuery('/finished-stock', {direction:'asc'}).includes('direction=asc'));
});

test('list state falls back to defaults for values outside the accepted vocabulary', () => {
  const defaults = {status:'active', direction:'asc', from:'', page:1, size:20};
  const rules = {status:listStatus, direction:sortDirection, from:/^\d{4}-\d{2}-\d{2}$/};
  const params = new URLSearchParams('status=everything&direction=sideways&from=last+tuesday&page=3');
  assert.deepEqual(readListState(params, defaults, rules), {status:'active', direction:'asc', from:'', page:3, size:20});
  const good = new URLSearchParams('status=inactive&direction=desc&from=2026-12-01');
  assert.deepEqual(readListState(good, defaults, rules), {status:'inactive', direction:'desc', from:'2026-12-01', page:1, size:20});
  // Free text stays free: a search term is not an enum.
  assert.equal(readListState(new URLSearchParams('search=anything at all'), {search:''}).search, 'anything at all');
});
