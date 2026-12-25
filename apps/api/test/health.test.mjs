import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from '../dist/app.js';

test('health endpoint serves real API status and no fake database readiness', async () => {
  const app = await createApp();
  try {
    await app.listen(0, '127.0.0.1');
    const base = await app.getUrl();
    const response = await fetch(`${base}/api/v1/health`);
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { status: 'ok', service: 'bismillah-api', database: 'not-configured' });
    assert.equal((await fetch(`${base}/api/v1/not-found`)).status, 404);
  } finally { await app.close(); }
});
