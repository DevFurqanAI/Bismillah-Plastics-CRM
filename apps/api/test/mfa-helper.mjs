import assert from 'node:assert/strict';
import {randomBytes} from 'node:crypto';
import {totpAt} from '../dist/auth/mfa-crypto.js';
export const installTestKey=()=>{const old=process.env.MFA_ENCRYPTION_KEY;process.env.MFA_ENCRYPTION_KEY=randomBytes(32).toString('hex');return()=>{if(old===undefined)delete process.env.MFA_ENCRYPTION_KEY;else process.env.MFA_ENCRYPTION_KEY=old;};};
export async function completeMfa(base,headers,response,secret){
 assert.equal(response.status,200);const body=await response.json();assert.match(body.kind,/^(enroll|verify)$/);assert.match(body.challenge,/^[A-Za-z0-9_-]{43}$/);assert.match(response.headers.get('set-cookie'),/Max-Age=0/);
 const key=body.setupKey??secret;assert.ok(key);const step=BigInt(Math.floor(Date.now()/30000));
 const result=await fetch(base+'/mfa/verify',{method:'POST',headers,body:JSON.stringify({challenge:body.challenge,code:totpAt(key,step)})});assert.equal(result.status,200);return {result,key,step,challenge:body.challenge};
}
