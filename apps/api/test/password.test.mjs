import { test } from 'node:test';
import assert from 'node:assert/strict';
import { assertNewPassword, hashPassword, verifyPassword } from '../dist/auth/password.js';
import { parseInitialIdentity, assertLocalDatabase, remoteBootstrapTarget } from '../dist/auth/bootstrap.js';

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

test('remote bootstrap targets are validated without loosening the local default', () => {
  const supabase = 'postgresql://postgres.ref:secret@aws-1-ap-southeast-1.pooler.supabase.com:5432/postgres';
  // The default guard still refuses anything that is not the local database,
  // so opting in has to be explicit rather than implied by the URL.
  assert.throws(() => assertLocalDatabase(supabase, 'bp_crm_dev'), /requires the local bp_crm_dev database/);
  // Opted in, the host comes back so the caller can have it typed to confirm.
  assert.equal(remoteBootstrapTarget(supabase), 'aws-1-ap-southeast-1.pooler.supabase.com');
  assert.equal(remoteBootstrapTarget('postgresql://u:p@db.example.com:5432/app?schema=public'), 'db.example.com');
  for (const bad of [
    'mysql://u:p@db.example.com:3306/app',
    'postgresql://u:p@db.example.com:5432/app?schema=private',
    'postgresql://u:p@db.example.com:5432/',
  ]) {
    assert.throws(() => remoteBootstrapTarget(bad), /requires a PostgreSQL database in the public schema/);
  }
});
