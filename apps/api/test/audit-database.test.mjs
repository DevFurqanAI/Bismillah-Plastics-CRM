// Who changed what, and who signed in, has to be answerable afterwards.
import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { recoverSuperAdmin, RecoveryTargetError } from '../dist/auth/bootstrap.js';
import { verifyPassword } from '../dist/auth/password.js';
import { password, today, withLive } from './live-harness.mjs';

const actionsOf = async (live, subjectId) => (await live.db.businessAudit.findMany({ where: { subjectId }, orderBy: { createdAt: 'asc' } })).map(row => row.action);

test('changes to master records name the person who made them', () => withLive(async live => {
  const owner = await live.user(), call = live.as(await live.signIn(owner));
  const admin = live.as(await live.signIn(await live.user('SUPER_ADMIN')));
  const made = {};
  for (const kind of ['product', 'customer', 'supplier']) {
    const path = `/${kind}s`, K = kind.toUpperCase();
    for (const key of [{}, { requestId: randomUUID() }]) {
      const { data } = await call(path, { method: 'POST', body: { name: 'First', ...key } });
      made[kind] = data.id;
      await call(`${path}/${data.id}`, { method: 'PATCH', body: { name: 'Second', revision: 1 } });
      // A refused change leaves nothing behind.
      await call(`${path}/${data.id}`, { method: 'PATCH', status: 409, body: { name: 'Stale', revision: 1 } });
      await call(`${path}/${data.id}/status`, { method: 'PATCH', body: { isActive: false, revision: 2 } });
      await call(`${path}/${data.id}/status`, { method: 'PATCH', body: { isActive: true, revision: 3 } });
      assert.deepEqual(await actionsOf(live, data.id), [K + '_CREATE', K + '_UPDATE', K + '_DEACTIVATE', K + '_ACTIVATE']);
    }
  }
  const price = { customerId: made.customer, productId: made.product, rate: '12.50', expectedRevision: 0 };
  await call('/sales/prices', { method: 'PUT', body: price });
  await call('/sales/prices', { method: 'PUT', status: 409, body: price });
  assert.equal((await actionsOf(live, made.customer)).filter(a => a === 'CUSTOMER_PRICE_SET').length, 1);
  const account = await call('/erp/registers/accounts', { method: 'POST', body: { requestId: randomUUID(), name: 'Till', kind: 'CASH', openingBalance: '0', openingDate: today } });
  assert.deepEqual(await actionsOf(live, account.data.id), ['ACCOUNT_CREATE']);

  const { data } = await admin('/erp/audit?pageSize=100');
  for (const [id, name] of [[made.product, 'Second'], [made.customer, 'Second'], [made.supplier, 'Second'], [account.data.id, 'Till']]) {
    const rows = data.filter(row => row.subjectId === id);
    assert.ok(rows.length); assert.ok(rows.every(row => row.subjectName === name && row.actorName === owner.displayName), name);
  }
}));

test('sign-in, sign-out and revoked sessions stay on record without credentials', () => withLive(async live => {
  const owner = await live.user(), id = owner.id;
  const first = await live.signIn(owner), phone = await live.signIn(owner, 'native');
  assert.deepEqual(await actionsOf(live, id), ['AUTHENTICATOR_ENROL', 'SIGN_IN_WEB', 'SIGN_IN_PHONE']);
  // A wrong password is not a sign-in.
  await live.send('/auth/login', { method: 'POST', headers: first, body: { email: owner.email, password: 'wrong ' + password } });
  assert.equal((await actionsOf(live, id)).length, 3);

  await live.send('/auth/logout', { method: 'POST', headers: phone });
  await live.send('/auth/logout', { method: 'POST', headers: phone });
  assert.deepEqual((await actionsOf(live, id)).slice(3), ['SIGN_OUT'], 'signing out twice is one sign-out');
  assert.equal(await live.db.authSession.count({ where: { userId: id } }), 1);

  await live.signIn(owner, 'native');
  assert.equal((await live.send('/auth/sessions', { method: 'DELETE', headers: first })).ok, true);
  assert.equal((await actionsOf(live, id)).at(-1), 'SESSION_REVOKE');
  assert.equal(await live.db.authSession.count({ where: { userId: id } }), 1, 'the session that asked stays');

  const session = await live.db.authSession.findFirstOrThrow({ where: { userId: id } }), user = await live.db.appUser.findUniqueOrThrow({ where: { id } });
  const kept = JSON.stringify(await live.db.businessAudit.findMany());
  for (const secret of [session.tokenHash, user.passwordHash, user.mfaSecret, password, first.Cookie.split('=')[1], owner.email]) assert.equal(kept.includes(secret), false);
}));

test('a Super Admin nobody can help is let back in from the server only', () => withLive(async live => {
  const admin = await live.user('SUPER_ADMIN'), owner = await live.user(), token = await live.signIn(admin);
  await live.db.recoveryCode.create({ data: { userId: admin.id, codeHash: 'a'.repeat(64) } });
  const temporary = 'a temporary passphrase';
  for (const email of [owner.email, 'nobody@example.invalid']) {
    await assert.rejects(recoverSuperAdmin(live.db, { email, password: temporary }), RecoveryTargetError);
  }
  await assert.rejects(recoverSuperAdmin(live.db, { email: admin.email, password: 'short' }));
  await live.as(token)('/auth/me');

  await recoverSuperAdmin(live.db, { email: ' ' + admin.email.toUpperCase(), password: temporary });
  await live.as(token)('/auth/me', { status: 401 });
  const row = await live.db.appUser.findUniqueOrThrow({ where: { id: admin.id } });
  assert.equal(await verifyPassword(row.passwordHash, temporary), true);
  assert.deepEqual([row.mustChangePassword, row.mfaSecret, row.mfaLastStep], [true, null, null]);
  assert.equal(await live.db.recoveryCode.count({ where: { userId: admin.id } }), 0);
  assert.equal((await actionsOf(live, admin.id)).at(-1), 'USER_RECOVERED_OFFLINE');
}));
