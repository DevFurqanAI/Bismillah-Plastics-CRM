import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parseEnv } from 'node:util';
import { randomUUID } from 'node:crypto';
import { createDatabaseClient } from '../dist/database/database.service.js';
import { bootstrapInitialAdmin, BootstrapClosedError, assertLocalDatabase } from '../dist/auth/bootstrap.js';
import { verifyPassword } from '../dist/auth/password.js';

test('live initial administrator bootstrap: atomic single creation, hash persistence and refusal of repeated setup', async () => {
  const url = parseEnv(readFileSync('.env.auth-test', 'utf8')).DATABASE_URL;
  assert.ok(url, 'Test configuration must be explicit');
  assertLocalDatabase(url, 'bp_crm_auth_test');
  const a = createDatabaseClient(url);
  const b = createDatabaseClient(url);
  const emails = [randomUUID()+'@example.invalid', randomUUID()+'@example.invalid'];
  const password = 'test-only long passphrase';
  let attempted = false;
  try {
    assert.equal(await a.appUser.count(), 0, 'Test database must have no accounts; do not delete unknown accounts');
    attempted = true;
    const results = await Promise.allSettled([
      bootstrapInitialAdmin(a, { email: emails[0], displayName: 'Test Admin One', password }),
      bootstrapInitialAdmin(b, { email: emails[1], displayName: 'Test Admin Two', password }),
    ]);
    const successes = results.filter(r => r.status === 'fulfilled');
    const failures = results.filter(r => r.status === 'rejected');
    assert.equal(successes.length, 1);
    assert.equal(failures.length, 1);
    assert.ok(failures[0].reason instanceof BootstrapClosedError);
    const result = successes[0].value;
    assert.equal(Object.hasOwn(result, 'passwordHash'), false);
    assert.equal(await b.appUser.count(), 1);
    const row = await b.appUser.findUniqueOrThrow({ where: { id: result.id } });
    assert.equal(row.role, 'SUPER_ADMIN');
    assert.equal(row.isActive, true);
    assert.notEqual(row.passwordHash, password);
    assert.equal(await verifyPassword(row.passwordHash, password), true);
    await assert.rejects(bootstrapInitialAdmin(b, { email: emails[0], displayName: 'Repeated', password }), BootstrapClosedError);
    // Verify DB-level uniqueness rather than relying only on application checks.
    await assert.rejects(b.appUser.create({ data: { email: row.email, displayName: 'Duplicate', passwordHash: row.passwordHash, role: 'OWNER' } }), e => e.code === 'P2002');
  } finally {
    try { if (attempted) await b.appUser.deleteMany({ where: { email: { in: emails } } }); }
    finally { await Promise.allSettled([a.$disconnect(), b.$disconnect()]); }
  }
});
