import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from '../dist/app.js';
import { DatabaseService } from '../dist/database/database.service.js';

test('API liveness without database configuration; honest degraded state', async () => {
  const original = process.env.DATABASE_URL;
  delete process.env.DATABASE_URL;
  let app;
  try {
    app = await createApp();
    await app.listen(0, '127.0.0.1');
    const base = await app.getUrl();
    const response = await fetch(`${base}/api/v1/health`);
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { status: 'ok', service: 'bismillah-api', database: 'not-configured' });
    assert.equal((await fetch(`${base}/api/v1/not-found`)).status, 404);
    // Simulate a failed database check, without pretending this is a live DB test.
    app.get(DatabaseService).status = async () => 'unavailable';
    const degraded = await fetch(`${base}/api/v1/health`);
    assert.equal(degraded.status, 200);
    assert.deepEqual(await degraded.json(), { status: 'degraded', service: 'bismillah-api', database: 'unavailable' });
  } finally {
    try { await app?.close(); } finally {
      if (original === undefined) delete process.env.DATABASE_URL;
      else process.env.DATABASE_URL = original;
    }
  }
});
