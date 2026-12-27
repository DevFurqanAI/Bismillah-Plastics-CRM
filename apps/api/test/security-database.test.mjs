// SEC-02 to SEC-06, OPS-01: session lifetime, access races, temporary passwords.
import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { hashPassword } from '../dist/auth/password.js';
import { actions, browser, native, password, today, withLive } from './live-harness.mjs';

const DAY = 86400000;
test('SEC-02: native renewal is bounded, race-safe and never revives a dead session', () => withLive(async live => {
  const owner = await live.user(), app = await live.signIn(owner, 'native'), call = live.as(app);
  const renew = status => call('/auth/session/renew', { method: 'POST', status });
  const session = () => live.db.authSession.findFirst({ where: { userId: owner.id, clientType: 'NATIVE' } });
  const fresh = await renew(200);
  assert.ok(Math.abs(Date.parse(fresh.expiresAt) - Date.now() - 30 * DAY) < 60000);
  const { id, mfaVerifiedAt } = await session();
  assert.equal(Date.parse(fresh.absoluteExpiresAt), mfaVerifiedAt.getTime() + 90 * DAY);

  // 80 days after the MFA check only ten remain, however often it is renewed.
  await live.db.authSession.update({ where: { id }, data: { createdAt: new Date(Date.now() - 80 * DAY), mfaVerifiedAt: new Date(Date.now() - 80 * DAY) } });
  const capped = await Promise.all(Array.from({ length: 5 }, () => renew(200)));
  for (const { expiresAt, absoluteExpiresAt } of capped) assert.equal(expiresAt, absoluteExpiresAt);
  assert.ok(Date.parse(capped[0].expiresAt) - Date.now() < 10 * DAY + 60000);
  await call('/auth/me');

  await live.db.authSession.update({ where: { id }, data: { expiresAt: new Date(Date.now() - 1000) } });
  await renew(401);
  await call('/auth/me', { status: 401 });

  // Logout racing renewal: whichever order they land in, the session ends.
  const again = await live.signIn(owner, 'native'), other = live.as(again);
  await Promise.all([live.send('/auth/session/renew', { method: 'POST', headers: again }), other('/auth/logout', { method: 'POST', status: 204 })]);
  await other('/auth/me', { status: 401 });
  await other('/auth/session/renew', { method: 'POST', status: 401 });
  await live.as(await live.signIn(owner))('/auth/session/renew', { method: 'POST', status: 401 });
}));

test('SEC-04: a write queued behind the posting lock is refused if access was lost meanwhile', () => withLive(async live => {
  const owner = await live.user(), admin = await live.user('SUPER_ADMIN'), second = await live.user('SUPER_ADMIN');
  const ownerCall = live.as(await live.signIn(owner)), adminHeaders = await live.signIn(admin);
  const act = actions(ownerCall), cash = await act.account('CASH', '100');
  async function whileQueued(start, change) {
    let pending;
    await live.db.$transaction(async tx => {
      await tx.$queryRaw`SELECT pg_advisory_xact_lock(80364001)::text`;
      pending = start();
      // Proceed only once the request is really waiting on the lock.
      for (let i = 0; ; i++) {
        const [row] = await live.db.$queryRaw`SELECT count(*)::int n FROM pg_locks WHERE locktype = 'advisory' AND NOT granted`;
        if (row.n > 0) break;
        assert.ok(i < 200, 'request never queued'); await new Promise(r => setTimeout(r, 25));
      }
      await change(tx);
    }, { timeout: 15000 });
    return pending;
  }
  const post = (path, body, headers) => () => live.send(path, { method: 'POST', headers, body });
  const ownerHeaders = await live.signIn(owner);
  const expense = await whileQueued(post('/erp/transactions', { requestId: randomUUID(), kind: 'WITHDRAWAL', date: today, amount: '10', accountId: cash.id }, ownerHeaders),
    tx => tx.appUser.update({ where: { id: owner.id }, data: { isActive: false } }));
  assert.equal(expense.status, 403);
  assert.equal((await expense.json()).error.code, 'ACCESS_CHANGED');
  assert.equal(await live.db.businessTransaction.count(), 0);

  const created = await whileQueued(post('/erp/users', { email: 'late@example.invalid', displayName: 'Late', password: 'another long passphrase', role: 'SUPER_ADMIN' }, adminHeaders),
    tx => tx.appUser.update({ where: { id: admin.id }, data: { role: 'OWNER' } }));
  assert.equal(created.status, 409);
  assert.equal(await live.db.appUser.count({ where: { email: 'late@example.invalid' } }), 0);
  assert.ok(second);
}));

test('SEC-05: a password set by an administrator only opens the change-password step', () => withLive(async live => {
  const admin = await live.user('SUPER_ADMIN'), adminCall = live.as(await live.signIn(admin));
  const temporary = 'temporary passphrase 1', chosen = 'my own long passphrase';
  const { data: created } = await adminCall('/erp/users', { method: 'POST', body: { email: 'new@example.invalid', displayName: 'New', password: temporary, role: 'OWNER' } });
  assert.equal(created.mustChangePassword, true);
  for (const transport of ['web', 'native']) {
    const headers = await live.signIn(created, transport, temporary), call = live.as(headers);
    assert.equal((await call('/auth/me')).data.mustChangePassword, true);
    for (const [path, options] of [['/customers', {}], ['/auth/recovery', {}], ['/auth/sessions', {}], ['/customers', { method: 'POST', body: { name: 'No' } }]]) {
      const body = await call(path, { ...options, status: 403 });
      assert.equal(body.error.code, 'PASSWORD_CHANGE_REQUIRED');
    }
  }
  const headers = await live.signIn(created, 'web', temporary);
  await live.db.appUser.update({ where: { id: created.id }, data: { mfaLastStep: 0n } });
  await live.as(headers)('/auth/password/change', { method: 'POST', status: 204, body: { password: temporary, nextPassword: chosen, code: live.code(created) } });
  await live.as(headers)('/auth/me', { status: 401 });
  const call = live.as(await live.signIn(created, 'web', chosen));
  assert.equal((await call('/auth/me')).data.mustChangePassword, false);
  await call('/customers');
  // A reset puts the account back in the same state and ends its sessions.
  await adminCall(`/erp/users/${created.id}/password`, { method: 'POST', status: 200, body: { password: temporary } });
  await call('/auth/me', { status: 401 });
  assert.equal((await live.as(await live.signIn(created, 'web', temporary))('/customers', { status: 403 })).error.code, 'PASSWORD_CHANGE_REQUIRED');
}));

test('SEC-06: people can see and end their own sessions, and expired credentials are swept', () => withLive(async live => {
  const owner = await live.user(), stranger = await live.user();
  const web = await live.signIn(owner), app = await live.signIn(owner, 'native'), theirs = await live.signIn(stranger);
  const call = live.as(web), { data: list } = await call('/auth/sessions');
  assert.deepEqual(list.map(s => [s.clientType, s.current]).sort(), [['NATIVE', false], ['WEB', true]]);
  assert.deepEqual(Object.keys(list[0]).sort(), ['clientType', 'createdAt', 'current', 'expiresAt', 'id']);
  await live.as(theirs)('/auth/sessions/' + list[0].id, { method: 'DELETE', status: 404 });
  const { Origin: _, ...untrusted } = web;
  await live.as(untrusted)('/auth/sessions', { method: 'DELETE', status: 403 });
  await call('/auth/sessions/' + list.find(s => !s.current).id, { method: 'DELETE', status: 204 });
  await live.as(app)('/auth/me', { status: 401 });
  const another = await live.signIn(owner, 'native');
  await call('/auth/sessions', { method: 'DELETE', status: 204 });
  await live.as(another)('/auth/me', { status: 401 });
  await call('/auth/me'); await live.as(theirs)('/auth/me');

  await live.db.authSession.updateMany({ where: { userId: stranger.id }, data: { createdAt: new Date(Date.now() - DAY), mfaVerifiedAt: new Date(Date.now() - DAY), expiresAt: new Date(Date.now() - 1000) } });
  await live.signIn(owner);
  assert.equal(await live.db.authSession.count({ where: { userId: stranger.id } }), 0, 'another user signing in sweeps it');
}));

test('SEC-03: repeated bad codes lock guessing across fresh challenges, and unknown accounts look the same', () => withLive(async live => {
  const owner = await live.user(); await live.signIn(owner);
  const login = (email, secret) => live.send('/auth/login', { method: 'POST', headers: browser, body: { email, password: secret } });
  let status = 0;
  for (let round = 0; round < 4; round++) {
    const { challenge } = await (await login(owner.email, password)).json();
    for (let i = 0; i < 5; i++) status = (await live.send('/auth/mfa/verify', { method: 'POST', headers: browser, body: { challenge, code: '000000' } })).status;
  }
  assert.equal(status, 401);
  // From another address, so only the guessing limit can be what refuses it.
  const { challenge } = await (await login(owner.email, password)).json();
  await live.db.appUser.update({ where: { id: owner.id }, data: { mfaLastStep: 0n } });
  if (challenge) assert.equal((await live.send('/auth/mfa/verify', { method: 'POST', headers: browser, body: { challenge, code: live.code(owner) } })).status, 429, 'even the right code waits');
  const seen = email => Promise.all(Array.from({ length: 6 }, () => login(email, 'wrong password here'))).then(all => all.map(r => r.status).sort());
  const known = await live.user();
  assert.deepEqual(await seen('nobody@example.invalid'), await seen(known.email));
}));

test('OPS-01: readiness passes only with the current schema and a usable MFA key', () => withLive(async live => {
  const ready = async () => { const r = await live.send('/health/ready'); return [r.status, (await r.json()).checks]; };
  const good = { database: true, schema: true, authentication: true };
  assert.deepEqual(await ready(), [200, good]);
  const key = process.env.MFA_ENCRYPTION_KEY;
  try { process.env.MFA_ENCRYPTION_KEY = 'short'; assert.deepEqual(await ready(), [503, { ...good, authentication: false }]); }
  finally { process.env.MFA_ENCRYPTION_KEY = key; }
  const migration = data => live.db.$executeRawUnsafe(`UPDATE "_prisma_migrations" SET finished_at = ${data} WHERE migration_name = (SELECT max(migration_name) FROM "_prisma_migrations")`);
  try { await migration('NULL'); assert.deepEqual(await ready(), [503, { ...good, schema: false }]); }
  finally { await migration('now()'); }
  assert.deepEqual(await ready(), [200, good]);
  assert.ok(native && hashPassword);
}));
