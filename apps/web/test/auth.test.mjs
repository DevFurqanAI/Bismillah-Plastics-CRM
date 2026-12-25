import test from 'node:test';
import assert from 'node:assert/strict';
import {parseIdentity,parseAccess,request,AuthError,parseChallenge} from '../src/features/auth/auth-api.ts';
test('identity and permissions reject invalid contracts',()=>{
 const identity={data:{id:'id',email:'test@example.com',displayName:'Test',role:'OWNER',isActive:true},expiresAt:'2027-01-01T00:00:00Z'};
 assert.deepEqual(parseIdentity(identity),identity);assert.throws(()=>parseIdentity({...identity,data:{...identity.data,isActive:false}}));assert.throws(()=>parseIdentity({...identity,expiresAt:'bad'}));
 assert.deepEqual(parseAccess({data:{role:'OWNER',permissions:['account.read.self']}}),{role:'OWNER',permissions:['account.read.self']});assert.throws(()=>parseAccess({data:{role:'UNKNOWN',permissions:[]}}));
});
test('client sends cookie credentials and CSRF header and handles status',async()=>{
 const original=globalThis.fetch;
 try{globalThis.fetch=async(url,opts)=>{assert.equal(url,'/api/v1/auth/logout');assert.equal(opts.credentials,'same-origin');assert.equal(opts.headers['X-BP-Request'],'1');return new Response(null,{status:204});};assert.equal(await request('/auth/logout',{}),undefined);
 globalThis.fetch=async()=>new Response(null,{status:401});await assert.rejects(request('/auth/me'),e=>e instanceof AuthError&&e.status===401);
 globalThis.fetch=async()=>{throw Error('offline');};await assert.rejects(request('/auth/me'),e=>e instanceof AuthError&&e.status===0);
 }finally{globalThis.fetch=original;}
});

test('MFA challenge response is validated and enrollment key is never accepted for verification-only response',()=>{const c={kind:'enroll',challenge:'a'.repeat(43),expiresAt:'2027-01-01T00:00:00Z',setupKey:'A'.repeat(32)};assert.deepEqual(parseChallenge(c),c);assert.throws(()=>parseChallenge({...c,kind:'verify'}));assert.throws(()=>parseChallenge({...c,setupKey:'bad'}));assert.deepEqual(parseChallenge({kind:'verify',challenge:c.challenge,expiresAt:c.expiresAt}),{kind:'verify',challenge:c.challenge,expiresAt:c.expiresAt});});
