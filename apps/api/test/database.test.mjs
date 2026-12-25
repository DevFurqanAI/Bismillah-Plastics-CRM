import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { createApp } from '../dist/app.js';
import { createDatabaseClient } from '../dist/database/database.service.js';

test('live PostgreSQL migration, committed decimal persistence and API readiness', async () => {
  const url = process.env.DATABASE_URL;
  assert.ok(url, 'DATABASE_URL is required for the live test');
  assert.equal(new URL(url).pathname, '/bp_crm_dev', 'Run this write test only against the dedicated development database');
  const id = randomUUID();
  const writer = createDatabaseClient(url);
  const reader = createDatabaseClient(url);
  let app;
  let inserted = false;
  try {
    await writer.foundationProbe.create({ data: { id, amount: '1234567890.12' } });
    inserted = true;
    await writer.$disconnect();
    const row = await reader.foundationProbe.findUniqueOrThrow({ where: { id } });
    assert.equal(row.amount.toFixed(2), '1234567890.12');
    app = await createApp();
    await app.listen(0, '127.0.0.1');
    const response = await fetch(`${await app.getUrl()}/api/v1/health`);
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { status: 'ok', service: 'bismillah-api', database: 'ready' });
  } finally {
    try {
      if (inserted) await reader.foundationProbe.deleteMany({ where: { id } });
    } finally {
      await Promise.allSettled([writer.$disconnect(), reader.$disconnect(), app?.close()]);
    }
  }
});
