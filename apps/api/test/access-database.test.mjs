import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parseEnv } from 'node:util';
import { randomUUID } from 'node:crypto';
import { createApp } from '../dist/app.js';
import { createDatabaseClient } from '../dist/database/database.service.js';
import { assertLocalDatabase } from '../dist/auth/bootstrap.js';
import { completeMfa, installTestKey } from './mfa-helper.mjs';
import { hashPassword } from '../dist/auth/password.js';

test('live authorization: both roles, explicit permissions, fresh role changes and revoked sessions', async () => {
  const url=parseEnv(readFileSync('.env.auth-test','utf8')).DATABASE_URL;
  assert.ok(url); assertLocalDatabase(url,'bp_crm_auth_test');
  const db=createDatabaseClient(url), old=process.env.DATABASE_URL;
  const emails=[randomUUID()+'@example.invalid',randomUUID()+'@example.invalid'];
  const password='test-only long passphrase';
  const created=[]; let app; const restoreKey=installTestKey();
  try {
    assert.equal(await db.appUser.count(),0,'Test database must contain no accounts');
    const passwordHash=await hashPassword(password);
    for(const [i,role] of ['SUPER_ADMIN','OWNER'].entries()) created.push(await db.appUser.create({data:{email:emails[i],displayName:'Access Test '+role,passwordHash,role},select:{id:true,email:true}}));
    process.env.DATABASE_URL=url;
    app=await createApp(); await app.listen(0,'127.0.0.1'); const base=await app.getUrl()+'/api/v1';
    const headers={Origin:'http://127.0.0.1:5173','X-BP-Request':'1','Content-Type':'application/json'};
    const login=async email=>{const res=await fetch(base+'/auth/login',{method:'POST',headers,body:JSON.stringify({email,password})});const {result}=await completeMfa(base+'/auth',headers,res);return result.headers.get('set-cookie').split(';')[0];};
    const [admin,owner]=[await login(emails[0]),await login(emails[1])];
    const get=(path,cookie)=>fetch(base+path,{headers:cookie?{Cookie:cookie}:{}});
    assert.equal((await get('/access/users/summary')).status,401);
    for(const [cookie,role,expected] of [[admin,'SUPER_ADMIN',['account.read.self','users.read', 'users.write', 'products.read', 'products.write', 'customers.read', 'customers.write', 'suppliers.read', 'suppliers.write','sales.read','sales.write','stock.read','stock.write','erp.read','erp.write']],[owner,'OWNER',['account.read.self', 'products.read', 'products.write', 'customers.read', 'customers.write', 'suppliers.read', 'suppliers.write','sales.read','sales.write','stock.read','stock.write','erp.read','erp.write']]]) {
      const result=await get('/access/me',cookie); assert.equal(result.status,200); assert.equal(result.headers.get('cache-control'),'no-store'); assert.deepEqual(await result.json(),{data:{role,permissions:expected}});
      assert.equal((await get('/auth/me',cookie)).status,200);
    }
    const summary=await get('/access/users/summary',admin); assert.equal(summary.status,200);
    const body=await summary.json(); assert.equal(body.data.length,2);
    assert.equal(body.data.reduce((n,row)=>n+row.count,0),2);
    for(const row of body.data) assert.deepEqual(Object.keys(row).sort(),['count','isActive','role']);
    const denied=await get('/access/users/summary',owner); assert.equal(denied.status,403); assert.equal((await denied.json()).error.code,'FORBIDDEN');
    // Role is read from PostgreSQL on every request, never from a client claim.
    await db.appUser.update({where:{id:created[0].id},data:{role:'OWNER'}});
    assert.equal((await get('/access/users/summary',admin)).status,403);
    await db.appUser.update({where:{id:created[0].id},data:{isActive:false}});
    assert.equal((await get('/access/me',admin)).status,401);
    const logout=await fetch(base+'/auth/logout',{method:'POST',headers:{...headers,Cookie:owner}}); assert.equal(logout.status,204);
    assert.equal((await get('/access/me',owner)).status,401);
    assert.equal((await fetch(base+'/auth/logout',{method:'POST',headers:{...headers,Cookie:owner}})).status,204);
  } finally {
    try { await app?.close(); } finally {
      restoreKey(); if(old===undefined) delete process.env.DATABASE_URL; else process.env.DATABASE_URL=old;
      try { for(const user of created) await db.appUser.deleteMany({where:{id:user.id,email:user.email}}); } finally { await db.$disconnect(); }
    }
  }
});
