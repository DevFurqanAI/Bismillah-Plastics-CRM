import test from 'node:test';
import assert from 'node:assert/strict';
import {newRecoveryCodes,recoveryHash,RECOVERY_PATTERN} from '../dist/auth/recovery.js';
test('recovery codes have 128-bit format, unique batches and account-bound normalized hashes',()=>{
 const codes=newRecoveryCodes();assert.equal(codes.length,10);assert.equal(new Set(codes).size,10);assert.ok(codes.every(c=>RECOVERY_PATTERN.test(c)));assert.equal(new Set([...codes,...newRecoveryCodes()]).size,20);
 const hash=recoveryHash('a',codes[0]);assert.match(hash,/^[0-9a-f]{64}$/);assert.equal(hash,recoveryHash('a',codes[0].toUpperCase()));assert.notEqual(hash,recoveryHash('b',codes[0]));assert.throws(()=>recoveryHash('a','123456'));
});
