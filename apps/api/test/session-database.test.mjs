import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parseEnv } from 'node:util';
import { randomUUID } from 'node:crypto';
import { createApp } from '../dist/app.js';
import { createDatabaseClient } from '../dist/database/database.service.js';
import { assertLocalDatabase, bootstrapInitialAdmin } from '../dist/auth/bootstrap.js';
import { completeMfa, installTestKey } from './mfa-helper.mjs';
import { tokenHash } from '../dist/auth/session.js';
import { totpAt } from '../dist/auth/mfa-crypto.js';
test('live auth HTTP: login, invalid credentials, CSRF, hashed session, expiry, inactive account, logout and replay rejection', async () => {
  const url = parseEnv(readFileSync('.env.auth-test','utf8')).DATABASE_URL;
  assert.ok(url); assertLocalDatabase(url,'bp_crm_auth_test');
  const db = createDatabaseClient(url), old = process.env.DATABASE_URL;
  const email = randomUUID()+'@example.invalid', password='test-only long passphrase';
  let app, user; const restoreKey=installTestKey();
  try {
    assert.equal(await db.appUser.count(),0,'Test database must contain no accounts');
    user = await bootstrapInitialAdmin(db,{email,displayName:'Session Test',password});
    process.env.DATABASE_URL=url;
    app=await createApp(); await app.listen(0,'127.0.0.1'); const base=await app.getUrl()+'/api/v1/auth';
    const headers={Origin:'http://127.0.0.1:5173','X-BP-Request':'1','Content-Type':'application/json'};
    const login=(body, h=headers)=>fetch(base+'/login',{method:'POST',headers:h,body:JSON.stringify(body)});
    assert.equal((await fetch(base+'/me')).status,401);
    assert.equal((await login({email,password},{...headers,Origin:'https://example.invalid'})).status,403);
    const wrong=await login({email,password:'wrong'}), unknown=await login({email:'unknown@example.invalid',password});
    assert.equal(wrong.status,401); assert.equal(unknown.status,401);
    assert.equal((await wrong.json()).error.code,(await unknown.json()).error.code);
    const first=await completeMfa(base,headers,await login({email,password})); const response=first.result;
    const body=await response.json(); assert.equal(body.data.id,user.id); assert.equal(Object.hasOwn(body,'token'),false); assert.equal(Object.hasOwn(body.data,'passwordHash'),false);
    const cookie=response.headers.get('set-cookie'); assert.match(cookie,/HttpOnly/); assert.match(cookie,/SameSite=Strict/); assert.match(cookie,/Max-Age=28800/);
    const pair=cookie.split(';')[0], token=pair.split('=')[1];
    const row=await db.authSession.findUniqueOrThrow({where:{tokenHash:tokenHash(token)}}); assert.notEqual(row.tokenHash,token);
    const me=()=>fetch(base+'/me',{headers:{Cookie:pair}});
    assert.equal((await me()).status,200);
    await db.appUser.update({where:{id:user.id},data:{isActive:false}}); assert.equal((await me()).status,401);
    await db.appUser.update({where:{id:user.id},data:{isActive:true}});
    assert.equal((await fetch(base+'/logout',{method:'POST',headers:{Cookie:pair}})).status,403);
    const logout=await fetch(base+'/logout',{method:'POST',headers:{...headers,Cookie:pair}}); assert.equal(logout.status,204); assert.match(logout.headers.get('set-cookie'),/Max-Age=0/); assert.equal((await me()).status,401);
    // Test-only clock-independent setup: reset replay step to exercise a second session.
    await db.appUser.update({where:{id:user.id},data:{mfaLastStep:0n}});
    const second=(await completeMfa(base,headers,await login({email,password}),first.key)).result;
    const pair2=second.headers.get('set-cookie').split(';')[0];
    await db.authSession.updateMany({where:{userId:user.id},data:{createdAt:new Date(Date.now()-10000),expiresAt:new Date(Date.now()-1000)}});
    assert.equal((await fetch(base+'/me',{headers:{Cookie:pair2}})).status,401);
    const fifth=await login({email,password}); assert.equal(fifth.status,200);
    assert.equal((await login({email,password})).status,200);
    const limited=await login({email,password}); assert.equal(limited.status,429);
  } finally {
    try { await app?.close(); } finally {
      restoreKey(); if(old===undefined) delete process.env.DATABASE_URL; else process.env.DATABASE_URL=old;
      try { if(user) await db.appUser.deleteMany({where:{id:user.id,email}}); } finally { await db.$disconnect(); }
    }
  }
});

test('live native (Flutter) auth: bearer token issuance, CSRF exemption, long-lived renewable session', async () => {
  const url = parseEnv(readFileSync('.env.auth-test','utf8')).DATABASE_URL;
  assert.ok(url); assertLocalDatabase(url,'bp_crm_auth_test');
  const db = createDatabaseClient(url), old = process.env.DATABASE_URL;
  const email = randomUUID()+'@example.invalid', password='test-only long passphrase';
  let app, user; const restoreKey=installTestKey();
  try {
    assert.equal(await db.appUser.count(),0,'Test database must contain no accounts');
    user = await bootstrapInitialAdmin(db,{email,displayName:'Native Session Test',password});
    process.env.DATABASE_URL=url;
    app=await createApp(); await app.listen(0,'127.0.0.1'); const base=await app.getUrl()+'/api/v1/auth';
    const native={'X-BP-Client':'native','Content-Type':'application/json'};
    // Native login needs no Origin or X-BP-Request header at all.
    const login=await fetch(base+'/login',{method:'POST',headers:native,body:JSON.stringify({email,password})});
    assert.equal(login.status,200); assert.equal(login.headers.get('set-cookie'),null);
    const challenge=await login.json();
    const step=BigInt(Math.floor(Date.now()/30000));
    const verify=await fetch(base+'/mfa/verify',{method:'POST',headers:native,
      body:JSON.stringify({challenge:challenge.challenge,code:totpAt(challenge.setupKey,step)})});
    assert.equal(verify.status,200); assert.equal(verify.headers.get('set-cookie'),null);
    const body=await verify.json();
    assert.match(body.token,/^[A-Za-z0-9_-]{43}$/); assert.equal(body.data.id,user.id); assert.equal(Object.hasOwn(body,'client'),false);
    const row=await db.authSession.findUniqueOrThrow({where:{tokenHash:tokenHash(body.token)}});
    assert.equal(row.clientType,'NATIVE');
    assert.ok(row.expiresAt.getTime()-Date.now() > 29*24*60*60*1000, 'native session should last roughly 30 days, not 8 hours');
    const bearer={Authorization:'Bearer '+body.token};
    assert.equal((await fetch(base+'/me',{headers:bearer})).status,200);
    // Bearer credential alone, without the native marker, still needs Origin/CSRF on a write.
    assert.equal((await fetch(base+'/session/renew',{method:'POST',headers:bearer})).status,403);
    const renew=await fetch(base+'/session/renew',{method:'POST',headers:{...bearer,...native}});
    assert.equal(renew.status,200); assert.ok((await renew.json()).expiresAt);
    // A renew call authenticated with a web cookie session is rejected: renewal is native-only.
    const webLogin=await fetch(base+'/login',{method:'POST',headers:{Origin:'http://127.0.0.1:5173','X-BP-Request':'1','Content-Type':'application/json'},
      body:JSON.stringify({email,password})});
    const webVerify=await fetch(base+'/mfa/verify',{method:'POST',headers:{Origin:'http://127.0.0.1:5173','X-BP-Request':'1','Content-Type':'application/json'},
      body:JSON.stringify({challenge:(await webLogin.json()).challenge,code:totpAt(challenge.setupKey,step+1n)})});
    const webCookie=webVerify.headers.get('set-cookie').split(';')[0];
    assert.equal((await fetch(base+'/session/renew',{method:'POST',headers:{Cookie:webCookie,Origin:'http://127.0.0.1:5173','X-BP-Request':'1'}})).status,401);
    const logout=await fetch(base+'/logout',{method:'POST',headers:{...bearer,...native}});
    assert.equal(logout.status,204); assert.equal(logout.headers.get('set-cookie'),null);
    assert.equal((await fetch(base+'/me',{headers:bearer})).status,401);
  } finally {
    try { await app?.close(); } finally {
      restoreKey(); if(old===undefined) delete process.env.DATABASE_URL; else process.env.DATABASE_URL=old;
      try { if(user) await db.appUser.deleteMany({where:{id:user.id,email}}); } finally { await db.$disconnect(); }
    }
  }
});
