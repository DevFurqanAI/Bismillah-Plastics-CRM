import test from 'node:test';import assert from 'node:assert/strict';import {readFileSync} from 'node:fs';import {parseEnv} from 'node:util';import {randomUUID} from 'node:crypto';
import {createApp} from '../dist/app.js';import {createDatabaseClient} from '../dist/database/database.service.js';import {assertLocalDatabase,bootstrapInitialAdmin} from '../dist/auth/bootstrap.js';import {totpAt,decryptSecret,readMfaKey} from '../dist/auth/mfa-crypto.js';import {installTestKey} from './mfa-helper.mjs';import {newRecoveryCodes,recoveryHash} from '../dist/auth/recovery.js';
test('live recovery: reauthentication, hashed codes, rotation, single use, restricted replacement and old-code invalidation',async()=>{
 const url=parseEnv(readFileSync('.env.auth-test','utf8')).DATABASE_URL;assert.ok(url);assertLocalDatabase(url,'bp_crm_auth_test');const db=createDatabaseClient(url),old=process.env.DATABASE_URL,restoreKey=installTestKey();let app,user;
 const email=randomUUID()+'@example.invalid',password='test-only long passphrase';
 try{
 assert.equal(await db.appUser.count(),0);user=await bootstrapInitialAdmin(db,{email,displayName:'Recovery test',password});process.env.DATABASE_URL=url;app=await createApp();await app.listen(0,'127.0.0.1');const root=await app.getUrl()+'/api/v1/auth';
 const headers={Origin:'http://127.0.0.1:5173','X-BP-Request':'1','Content-Type':'application/json'};
 const post=(path,body,cookie)=>fetch(root+path,{method:'POST',headers:{...headers,...(cookie?{Cookie:cookie}:{})},body:JSON.stringify(body)});
 const get=(path,cookie)=>fetch(root+path,{headers:cookie?{Cookie:cookie}:{}});
 const login=async()=>{const r=await post('/login',{email,password});assert.equal(r.status,200);return r.json();};
 const code=secret=>totpAt(secret,BigInt(Math.floor(Date.now()/30000)));
 const cookie=r=>{assert.equal(r.status,200);return r.headers.get('set-cookie').split(';')[0];};
 const a=await login();assert.equal(a.kind,'enroll');const original=cookie(await post('/mfa/verify',{challenge:a.challenge,code:code(a.setupKey)}));
 assert.equal((await get('/recovery')).status,401);assert.deepEqual(await (await get('/recovery',original)).json(),{remaining:0});
 // Only in the isolated test DB, reset the replay counter to avoid waiting for a real clock interval.
 await db.appUser.update({where:{id:user.id},data:{mfaLastStep:0n}});
 assert.equal((await post('/recovery/generate',{password:'wrong',code:code(a.setupKey)},original)).status,401);
 const generated=await post('/recovery/generate',{password,code:code(a.setupKey)},original);const rotated=cookie(generated),first=await generated.json();assert.equal(first.codes.length,10);assert.equal(Object.hasOwn(first,'token'),false);assert.equal((await get('/me',original)).status,401);assert.equal((await get('/me',rotated)).status,200);
 const rows=await db.recoveryCode.findMany({where:{userId:user.id}});assert.equal(rows.length,10);assert.deepEqual(new Set(rows.map(r=>r.codeHash)),new Set(first.codes.map(c=>recoveryHash(user.id,c))));
 await db.appUser.update({where:{id:user.id},data:{mfaLastStep:0n}});
 const second=await post('/recovery/generate',{password,code:code(a.setupKey)},rotated);const current=cookie(second),batch=await second.json();assert.equal((await get('/me',rotated)).status,401);
 const b=await login();assert.equal(b.kind,'verify');assert.equal((await post('/mfa/recover',{challenge:b.challenge,code:first.codes[0]})).status,401);
 const invalid=newRecoveryCodes()[0];assert.equal((await post('/mfa/recover',{challenge:b.challenge,code:invalid})).status,401);
 const results=await Promise.all([post('/mfa/recover',{challenge:b.challenge,code:batch.codes[0]}),post('/mfa/recover',{challenge:b.challenge,code:batch.codes[0]})]);assert.deepEqual(results.map(r=>r.status).sort(),[200,401]);
 const replacement=await results.find(r=>r.status===200).json();assert.equal(replacement.kind,'enroll');assert.notEqual(replacement.setupKey,a.setupKey);assert.equal(await db.recoveryCode.count({where:{userId:user.id}}),9);assert.equal((await get('/me',current)).status,401);assert.equal(await db.authSession.count(),0);
 assert.equal((await get('/me','bp_dev_session='+replacement.challenge)).status,401);assert.equal((await post('/mfa/recover',{challenge:replacement.challenge,code:batch.codes[1]})).status,401);
 assert.equal(decryptSecret((await db.appUser.findUniqueOrThrow({where:{id:user.id}})).mfaSecret,user.id,readMfaKey()),a.setupKey);
 const completed=cookie(await post('/mfa/verify',{challenge:replacement.challenge,code:code(replacement.setupKey)}));assert.equal((await get('/me',completed)).status,200);assert.deepEqual(await (await get('/recovery',completed)).json(),{remaining:0});assert.equal(decryptSecret((await db.appUser.findUniqueOrThrow({where:{id:user.id}})).mfaSecret,user.id,readMfaKey()),replacement.setupKey);assert.equal((await post('/mfa/verify',{challenge:replacement.challenge,code:code(replacement.setupKey)})).status,401);
 }finally{try{await app?.close();}finally{restoreKey();if(old===undefined)delete process.env.DATABASE_URL;else process.env.DATABASE_URL=old;try{if(user)await db.appUser.deleteMany({where:{id:user.id,email}});}finally{await db.$disconnect();}}}
});
