import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parseEnv } from 'node:util';
import { randomUUID } from 'node:crypto';
import { createApp } from '../dist/app.js';
import { createDatabaseClient } from '../dist/database/database.service.js';
import { assertLocalDatabase, bootstrapInitialAdmin } from '../dist/auth/bootstrap.js';
import { totpAt } from '../dist/auth/mfa-crypto.js';
import { tokenHash } from '../dist/auth/session.js';
import { installTestKey } from './mfa-helper.mjs';

test('live MFA cancellation is idempotent, cannot delete a newer challenge, and serializes with verification', async () => {
  const url = parseEnv(readFileSync('.env.auth-test', 'utf8')).DATABASE_URL;
  assert.ok(url);
  assertLocalDatabase(url, 'bp_crm_auth_test');
  const db = createDatabaseClient(url), old = process.env.DATABASE_URL, restoreKey = installTestKey();
  const email = randomUUID() + '@example.invalid', password = 'test-only long passphrase';
  let app, user;
  try {
    assert.equal(await db.appUser.count(), 0);
    user = await bootstrapInitialAdmin(db, { email, password, displayName: 'Cancellation test' });
    process.env.DATABASE_URL = url;
    app = await createApp(); await app.listen(0, '127.0.0.1');
    const root = await app.getUrl() + '/api/v1/auth';
    const headers = { Origin: 'http://127.0.0.1:5173', 'X-BP-Request': '1', 'Content-Type': 'application/json' };
    const post = (path, body) => fetch(root + path, { method: 'POST', headers, body: JSON.stringify(body) });
    const login = async () => {
      const response = await post('/login', { email, password });
      assert.equal(response.status, 200);
      assert.equal(response.headers.get('cache-control'), 'no-store');
      const challenge = await response.json(); assert.equal(challenge.kind, 'enroll'); return challenge;
    };
    const cancel = challenge => post('/mfa/cancel', { challenge: challenge.challenge });
    const verify = challenge => post('/mfa/verify', { challenge: challenge.challenge, code: totpAt(challenge.setupKey, BigInt(Math.floor(Date.now() / 30000))) });
    const first = await login();
    assert.equal((await cancel(first)).status, 204);
    assert.equal((await cancel(first)).status, 204);
    assert.equal((await verify(first)).status, 401);
    assert.equal(await db.authSession.count(), 0);
    const oldChallenge = await login(), latest = await login();
    assert.equal((await cancel(oldChallenge)).status, 204);
    assert.equal((await db.mfaChallenge.findUniqueOrThrow({ where: { userId: user.id } })).tokenHash, tokenHash(latest.challenge));
    assert.equal((await verify(oldChallenge)).status, 401);
    // Exactly one ordering wins; cancellation must never create a server error.
    const [cancelled, verified] = await Promise.all([cancel(latest), verify(latest)]);
    assert.equal(cancelled.status, 204);
    assert.ok([200, 401].includes(verified.status), `Unexpected verification status: ${verified.status}`);
    assert.equal(await db.mfaChallenge.count({ where: { userId: user.id } }), 0);
    assert.equal(await db.authSession.count({ where: { userId: user.id } }), verified.status === 200 ? 1 : 0);
    assert.equal((await verify(latest)).status, 401);
    if (verified.status === 200) {
      const cookie = verified.headers.get('set-cookie').split(';')[0];
      assert.equal((await fetch(root + '/me', { headers: { Cookie: cookie } })).status, 200);
    }
  } finally {
    try { await app?.close(); } finally {
      restoreKey();
      if (old === undefined) delete process.env.DATABASE_URL; else process.env.DATABASE_URL = old;
      try { if (user) await db.appUser.deleteMany({ where: { id: user.id, email } }); }
      finally { await db.$disconnect(); }
    }
  }
});
