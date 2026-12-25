import test from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from '../dist/app.js';

// Actual HTTP guards and validation, deliberately without a database or credentials.
test('all authentication writes reject untrusted origins and malformed secret inputs without reflection', async () => {
  const old = process.env.DATABASE_URL;
  delete process.env.DATABASE_URL;
  let app;
  try {
    app = await createApp();
    await app.listen(0, '127.0.0.1');
    const base = await app.getUrl() + '/api/v1/auth';
    const trusted = { Origin: 'http://127.0.0.1:5173', 'X-BP-Request': '1', 'Content-Type': 'application/json' };
    const paths = ['/login', '/mfa/verify', '/mfa/recover', '/mfa/cancel', '/recovery/generate', '/logout'];
    for (const path of paths) {
      for (const headers of [{ ...trusted, Origin: 'https://example.invalid' }, { Origin: trusted.Origin, 'Content-Type': 'application/json' }]) {
        const res = await fetch(base + path, { method: 'POST', headers, body: '{}' });
        assert.equal(res.status, 403, path);
        assert.equal(res.headers.get('cache-control'), 'no-store');
      }
    }
    const marker = 'test-secret-must-not-be-reflected';
    for (const path of ['/login', '/mfa/verify', '/mfa/recover', '/mfa/cancel']) {
      const res = await fetch(base + path, { method: 'POST', headers: trusted, body: JSON.stringify({ challenge: marker, code: marker, password: marker }) });
      assert.equal(res.status, 400, path);
      assert.equal(res.headers.get('cache-control'), 'no-store');
      assert.equal((await res.text()).includes(marker), false);
    }
    const res = await fetch(base + '/recovery');
    assert.equal(res.status, 401);
    assert.equal(res.headers.get('cache-control'), 'no-store');
    assert.equal((await fetch(base + '/recovery/generate', { method: 'POST', headers: trusted, body: '{}' })).status, 401);
    const logout = await fetch(base + '/logout', { method: 'POST', headers: trusted, body: '{}' });
    assert.equal(logout.status, 204);
    assert.match(logout.headers.get('set-cookie'), /HttpOnly; SameSite=Strict; Max-Age=0/);
    assert.equal(logout.headers.get('cache-control'), 'no-store');
  } finally {
    try { await app?.close(); } finally {
      if (old === undefined) delete process.env.DATABASE_URL; else process.env.DATABASE_URL = old;
    }
  }
});
