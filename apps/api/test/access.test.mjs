import { test } from 'node:test';
import assert from 'node:assert/strict';
import { AccessGuard } from '../dist/auth/access.guard.js';
import { permissionsFor, hasPermissions } from '../dist/auth/access-policy.js';
import { ApiError } from '../dist/common/http/api-error.js';
import { ACCESS } from '../dist/auth/access.decorators.js';
import { createApp } from '../dist/app.js';

test('permission registry uses explicit role allowlists and rejects unknown values', () => {
  assert.deepEqual(permissionsFor('OWNER'), ['account.read.self', 'products.read', 'products.write', 'customers.read', 'customers.write', 'suppliers.read', 'suppliers.write','sales.read','sales.write','stock.read','stock.write','erp.read','erp.write']);
  assert.equal(hasPermissions('SUPER_ADMIN', ['account.read.self','users.read']), true);
  assert.equal(hasPermissions('OWNER', ['account.read.self','users.read']), false);
  for (const role of ['unknown','constructor','__proto__']) assert.deepEqual(permissionsFor(role), []);
  assert.equal(hasPermissions('SUPER_ADMIN', ['unknown']), false);
  assert.equal(hasPermissions('SUPER_ADMIN', []), false);
});

test('global access policy denies unclassified handlers, enforces all requirements and checks write origins', async () => {
  const handler = () => {};
  let policy, role = 'OWNER', authenticated = false;
  const request = { headers: {}, method:'GET' };
  const response = { setHeader() {} };
  const ctx = { getType: () => 'http', getHandler: () => handler, switchToHttp: () => ({ getRequest: () => request, getResponse: () => response }) };
  const guard = new AccessGuard({ get(key, target) { assert.equal(key, ACCESS); assert.equal(target, handler); return policy; } }, { async me() { if (!authenticated) throw new ApiError('UNAUTHORIZED','Authentication required.',401); return { data:{role}, expiresAt:new Date() }; } });
  const rejects = status => assert.rejects(guard.canActivate(ctx), e => e.getStatus() === status);
  await rejects(401);
  authenticated = true;
  await rejects(403);
  policy = {kind:'authenticated', roles:['SUPER_ADMIN'], permissions:['account.read.self']};
  await rejects(403);
  policy = {kind:'authenticated', roles:['OWNER'], permissions:['users.read']};
  await rejects(403);
  policy = {kind:'authenticated', permissions:['account.read.self']};
  assert.equal(await guard.canActivate(ctx),true);
  assert.equal(request.identity.data.role,'OWNER');
  role = 'unknown'; await rejects(403);
  policy = {kind:'public'}; authenticated = false;
  assert.equal(await guard.canActivate(ctx),true);
  request.method = 'POST'; await rejects(403);
  request.headers = { origin:'http://127.0.0.1:5173', 'x-bp-request':'1' };
  assert.equal(await guard.canActivate(ctx),true);
});

test('real HTTP protects access endpoints without a database and documents cookie security', async () => {
  const old=process.env.DATABASE_URL; delete process.env.DATABASE_URL;
  let app;
  try {
    app=await createApp(); await app.listen(0,'127.0.0.1'); const base=await app.getUrl()+'/api/v1';
    for(const path of ['/auth/me','/access/me','/access/users/summary']) {
      const res=await fetch(base+path); assert.equal(res.status,401); assert.equal((await res.json()).error.code,'UNAUTHORIZED');
    }
    assert.equal((await fetch(base+'/health')).status,200);
    const doc=await (await fetch(base+'/docs-json')).json();
    assert.equal(doc.components.securitySchemes.session.name,'bp_dev_session');
    for(const path of ['/auth/me','/access/me','/access/users/summary']) assert.deepEqual(doc.paths['/api/v1'+path].get.security,[{bearer:[]},{session:[]}]);
    assert.equal((await fetch(base+'/auth/logout',{method:'POST'})).status,403);
  } finally { try { await app?.close(); } finally { if(old===undefined) delete process.env.DATABASE_URL; else process.env.DATABASE_URL=old; } }
});
