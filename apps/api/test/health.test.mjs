import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from '../dist/app.js';
import { readdirSync } from 'node:fs';
import { DatabaseService, REQUIRED_MIGRATION } from '../dist/database/database.service.js';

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
    const notReady = await fetch(`${base}/api/v1/health/ready`);
    assert.equal(notReady.status, 503);
    assert.equal((await notReady.json()).checks.database, false);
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

test('readiness waits for the newest migration in the repository', () => {
  const newest = readdirSync(new URL('../prisma/migrations', import.meta.url)).filter(name => /^\d{14}_/.test(name)).sort().at(-1);
  assert.equal(REQUIRED_MIGRATION, newest);
});
