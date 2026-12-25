import test from 'node:test';import assert from 'node:assert/strict';import {readFileSync} from 'node:fs';import {parseEnv} from 'node:util';import {randomUUID} from 'node:crypto';
import {createApp} from '../dist/app.js';import {createDatabaseClient} from '../dist/database/database.service.js';import {assertLocalDatabase,bootstrapInitialAdmin} from '../dist/auth/bootstrap.js';import {totpAt} from '../dist/auth/mfa-crypto.js';import {installTestKey} from './mfa-helper.mjs';import {tokenHash} from '../dist/auth/session.js';
test('live mandatory MFA: restricted enrollment, persistent attempts, expiry, replay and atomic single use',async()=>{
 const url=parseEnv(readFileSync('.env.auth-test','utf8')).DATABASE_URL;assert.ok(url);assertLocalDatabase(url,'bp_crm_auth_test');const db=createDatabaseClient(url),old=process.env.DATABASE_URL,restoreKey=installTestKey();let app,user;
 const email=randomUUID()+'@example.invalid',password='test-only long passphrase';
 try{
 assert.equal(await db.appUser.count(),0);user=await bootstrapInitialAdmin(db,{email,displayName:'MFA test',password});process.env.DATABASE_URL=url;app=await createApp();await app.listen(0,'127.0.0.1');const root=await app.getUrl()+'/api/v1';
 const headers={Origin:'http://127.0.0.1:5173','X-BP-Request':'1','Content-Type':'application/json'};
 const post=(path,body)=>fetch(root+path,{method:'POST',headers,body:JSON.stringify(body)});
 const login=async()=>{const r=await post('/auth/login',{email,password});assert.equal(r.status,200);assert.match(r.headers.get('set-cookie'),/Max-Age=0/);return r.json();};
 const verify=(challenge,code)=>post('/auth/mfa/verify',{challenge,code});
 const a=await login();assert.equal(a.kind,'enroll');assert.match(a.setupKey,/^[A-Z2-7]{32}$/);assert.equal(await db.authSession.count(),0);assert.equal((await fetch(root+'/access/me',{headers:{Cookie:'bp_dev_session='+a.challenge}})).status,401);
 const row=await db.mfaChallenge.findUniqueOrThrow({where:{userId:user.id}});assert.equal(row.tokenHash,tokenHash(a.challenge));assert.notEqual(row.pendingSecret,a.setupKey);
 // Choose a code guaranteed not to match any accepted neighboring counter.
 const step=()=>BigInt(Math.floor(Date.now()/30000));const t=step(),valid=new Set([-2n,-1n,0n,1n,2n].map(d=>totpAt(a.setupKey,t+d)));let wrong=0;while(valid.has(String(wrong).padStart(6,'0')))wrong++;
 for(let i=0;i<5;i++)assert.equal((await verify(a.challenge,String(wrong).padStart(6,'0'))).status,401);
 assert.equal((await db.mfaChallenge.findUniqueOrThrow({where:{userId:user.id}})).attempts,5);assert.equal((await verify(a.challenge,totpAt(a.setupKey,step()))).status,401);
 const b=await login();await db.mfaChallenge.update({where:{userId:user.id},data:{expiresAt:new Date(Date.now()-1000)}});assert.equal((await verify(b.challenge,totpAt(b.setupKey,step()))).status,401);
 const c=await login();const acceptedStep=step(),code=totpAt(c.setupKey,acceptedStep);const results=await Promise.all([verify(c.challenge,code),verify(c.challenge,code)]);assert.deepEqual(results.map(r=>r.status).sort(),[200,401]);assert.equal(await db.authSession.count(),1);
 const success=results.find(r=>r.status===200);const cookie=success.headers.get('set-cookie').split(';')[0];assert.equal((await fetch(root+'/auth/me',{headers:{Cookie:cookie}})).status,200);
 const saved=await db.appUser.findUniqueOrThrow({where:{id:user.id}});assert.notEqual(saved.mfaSecret,c.setupKey);assert.equal(saved.mfaLastStep,acceptedStep);
 const d=await login();assert.equal(d.kind,'verify');assert.equal(Object.hasOwn(d,'setupKey'),false);assert.equal((await verify(d.challenge,code)).status,401);assert.equal((await post('/auth/mfa/cancel',{challenge:d.challenge})).status,204);assert.equal((await verify(d.challenge,totpAt(c.setupKey,step()))).status,401);
 }finally{try{await app?.close();}finally{restoreKey();if(old===undefined)delete process.env.DATABASE_URL;else process.env.DATABASE_URL=old;try{if(user)await db.appUser.deleteMany({where:{id:user.id,email}});}finally{await db.$disconnect();}}}
});
