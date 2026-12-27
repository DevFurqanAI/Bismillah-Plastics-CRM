import test from 'node:test';
import assert from 'node:assert/strict';
import {parseIdentity,parseAccess,request,AuthError,parseChallenge,parseRecoveryCodes,parseRecoveryStatus,loadSession,otpauthUri} from '../src/features/auth/auth-api.ts';
test('identity and permissions reject invalid contracts',()=>{
 const identity={data:{id:'id',email:'test@example.com',displayName:'Test',role:'OWNER',isActive:true},expiresAt:'2027-01-01T00:00:00Z'};
 assert.deepEqual(parseIdentity(identity),identity);assert.throws(()=>parseIdentity({...identity,data:{...identity.data,isActive:false}}));assert.throws(()=>parseIdentity({...identity,expiresAt:'bad'}));
 assert.deepEqual(parseAccess({data:{role:'OWNER',permissions:['account.read.self']}}),{role:'OWNER',permissions:['account.read.self']});assert.throws(()=>parseAccess({data:{role:'UNKNOWN',permissions:[]}}));
});
test('client sends cookie credentials and CSRF header and handles status',async()=>{
 const original=globalThis.fetch;
 try{globalThis.fetch=async(url,opts)=>{assert.equal(url,'/api/v1/auth/logout');assert.equal(opts.credentials,'same-origin');assert.equal(opts.cache,'no-store');assert.equal(opts.headers['X-BP-Request'],'1');return new Response(null,{status:204});};assert.equal(await request('/auth/logout',{}),undefined);
 globalThis.fetch=async()=>new Response(null,{status:401});await assert.rejects(request('/auth/me'),e=>e instanceof AuthError&&e.status===401);
 globalThis.fetch=async()=>{throw Error('offline');};await assert.rejects(request('/auth/me'),e=>e instanceof AuthError&&e.status===0);
 }finally{globalThis.fetch=original;}
});

test('MFA challenge response is validated and enrollment key is never accepted for verification-only response',()=>{const c={kind:'enroll',challenge:'a'.repeat(43),expiresAt:'2027-01-01T00:00:00Z',setupKey:'A'.repeat(32)};assert.deepEqual(parseChallenge(c),c);assert.throws(()=>parseChallenge({...c,kind:'verify'}));assert.throws(()=>parseChallenge({...c,setupKey:'bad'}));assert.deepEqual(parseChallenge({kind:'verify',challenge:c.challenge,expiresAt:c.expiresAt}),{kind:'verify',challenge:c.challenge,expiresAt:c.expiresAt});});

test('authenticator QR names the entry and matches the server TOTP parameters',()=>{
 const uri=otpauthUri('A'.repeat(32),'owner+1@example.invalid');
 assert.ok(uri.startsWith('otpauth://totp/'));
 const [label,query]=uri.slice('otpauth://totp/'.length).split('?');
 assert.equal(decodeURIComponent(label),'Bismillah Plastics CRM:owner+1@example.invalid');
 // Google Authenticator shows a literal "+" if spaces are form-encoded.
 assert.ok(query.includes('issuer=Bismillah%20Plastics%20CRM'));
 assert.deepEqual(Object.fromEntries(new URLSearchParams(query)),{secret:'A'.repeat(32),issuer:'Bismillah Plastics CRM',algorithm:'SHA1',digits:'6',period:'30'});
});

test('recovery responses validate counts, distinct codes and format',()=>{const codes=Array.from({length:10},(_,i)=>i.toString(16).padStart(8,'0')+'-01234567-89abcdef-01234567');assert.equal(parseRecoveryStatus({remaining:0}),0);assert.throws(()=>parseRecoveryStatus({remaining:11}));assert.deepEqual(parseRecoveryCodes({remaining:10,codes}),codes);assert.throws(()=>parseRecoveryCodes({remaining:10,codes:Array(10).fill(codes[0])}));assert.throws(()=>parseRecoveryCodes({remaining:10,codes:['bad',...codes.slice(1)]}));});

 test('session restoration rejects mismatched roles and permission lookup failure', async () => {
 const original=globalThis.fetch;
 const identity={data:{id:'id',email:'test@example.com',displayName:'Test',role:'OWNER',isActive:true},expiresAt:'2027-01-01T00:00:00Z'};
 try {
  globalThis.fetch=async(url)=>url.endsWith('/auth/me')?Response.json(identity):Response.json({data:{role:'SUPER_ADMIN',permissions:['users.read']}});
  await assert.rejects(loadSession(),e=>e instanceof AuthError&&e.status===0);
  globalThis.fetch=async(url)=>url.endsWith('/auth/me')?Response.json(identity):new Response(null,{status:401});
  await assert.rejects(loadSession(),e=>e instanceof AuthError&&e.status===401);
  globalThis.fetch=async(url)=>url.endsWith('/auth/me')?Response.json(identity):Response.json({data:{role:'OWNER',permissions:['account.read.self']}});
  assert.deepEqual(await loadSession(),{identity,access:{role:'OWNER',permissions:['account.read.self']}});
 } finally {globalThis.fetch=original;}
});
