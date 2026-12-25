import { test } from 'node:test';
import assert from 'node:assert/strict';
import { assertNewPassword, hashPassword, verifyPassword } from '../dist/auth/password.js';
import { parseInitialIdentity, assertLocalDatabase } from '../dist/auth/bootstrap.js';

test('new password policy and canonical account identity', () => {
  assert.throws(() => assertNewPassword('short'));
  assert.throws(() => assertNewPassword('x'.repeat(129)));
  assert.throws(() => assertNewPassword('long password\u0000here'));
  assert.doesNotThrow(() => assertNewPassword('a long passphrase with spaces'));
  assert.deepEqual(parseInitialIdentity(' Admin@Example.COM ', ' Test Admin '), { email: 'admin@example.com', displayName: 'Test Admin' });
  for (const email of ['bad', '', 'x'.repeat(255)+'@example.com']) assert.throws(() => parseInitialIdentity(email, 'Test Admin'));
  assert.throws(() => parseInitialIdentity('admin@example.com', ' '));
  assert.throws(() => assertLocalDatabase('postgresql://u:p@127.0.0.1/bp_crm_dev', 'bp_crm_auth_test'));
  assert.throws(() => assertLocalDatabase('postgresql://u:p@remote.invalid/bp_crm_auth_test', 'bp_crm_auth_test'));
  assert.throws(() => assertLocalDatabase('postgresql://u:p@127.0.0.1/bp_crm_auth_test?schema=other', 'bp_crm_auth_test'));
});

test('Argon2id uses unique salts, stores cost parameters, and rejects wrong passwords', async () => {
  const password = 'test only passphrase 2026';
  const first = await hashPassword(password);
  const second = await hashPassword(password);
  assert.match(first, /^\$argon2id\$v=19\$m=65536,t=3,p=1\$/);
  assert.notEqual(first, second);
  assert.equal(await verifyPassword(first, password), true);
  assert.equal(await verifyPassword(first, 'wrong test passphrase'), false);
  assert.equal(await verifyPassword('not-a-hash', password), false);
});
