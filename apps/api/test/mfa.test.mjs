import test from 'node:test';import assert from 'node:assert/strict';
import {randomBytes} from 'node:crypto';
import {base32Encode,base32Decode,totpAt,matchTotp,encryptSecret,decryptSecret,newSecret,readMfaKey} from '../dist/auth/mfa-crypto.js';
test('RFC 6238 SHA1 vectors (six-digit suffix), base32 and replay boundary',()=>{
 const secret=base32Encode(Buffer.from('12345678901234567890'));assert.equal(base32Decode(secret).toString(),'12345678901234567890');
 for(const [time,code] of [[59,'287082'],[1111111109,'081804'],[1111111111,'050471'],[1234567890,'005924'],[2000000000,'279037'],[20000000000,'353130']])assert.equal(totpAt(secret,BigInt(Math.floor(time/30))),code);
 assert.equal(matchTotp(secret,'287082',59000,null),1n);assert.equal(matchTotp(secret,'287082',59000,1n),null);assert.equal(matchTotp(secret,'287082',150000,null),null);
});
test('MFA authenticated encryption binds secret to account and rejects tampering',()=>{
 const secret=newSecret(),key=randomBytes(32),encrypted=encryptSecret(secret,'user-a',key);assert.equal(decryptSecret(encrypted,'user-a',key),secret);assert.notEqual(encryptSecret(secret,'user-a',key),encrypted);assert.throws(()=>decryptSecret(encrypted,'user-b',key));assert.throws(()=>decryptSecret(encrypted,'user-a',randomBytes(32)));assert.throws(()=>decryptSecret(encrypted.slice(0,-1)+(encrypted.endsWith('0')?'1':'0'),'user-a',key));assert.throws(()=>readMfaKey({}));
});
