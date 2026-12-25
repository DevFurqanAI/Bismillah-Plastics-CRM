import { test } from 'node:test';
import assert from 'node:assert/strict';
import { LoginLimiter, newToken, tokenHash, readSessionCookie, requireTrustedWrite } from '../dist/auth/session.js';
test('session tokens are random, hashed and duplicate cookies rejected', () => {
  const a = newToken(), b = newToken();
  assert.match(a,/^[A-Za-z0-9_-]{43}$/); assert.notEqual(a,b); assert.match(tokenHash(a),/^[a-f0-9]{64}$/);
  assert.equal(readSessionCookie({headers:{cookie:'bp_dev_session='+a}}),a);
  assert.equal(readSessionCookie({headers:{cookie:'bp_dev_session='+a+'; bp_dev_session='+b}}),undefined);
});
test('login throttling bounds attempts and concurrent work', () => {
  const limiter = new LoginLimiter(), now = 100000;
  const a = limiter.enter('a',now), b = limiter.enter('b',now);
  assert.throws(()=>limiter.enter('c',now), e=>e.getStatus()===429); a(); b();
  for(let i=0;i<4;i++) limiter.enter('a',now)();
  assert.throws(()=>limiter.enter('a',now), e=>e.getStatus()===429);
  limiter.enter('a',now+60000)();
});
test('auth writes require exact trusted origin and custom header', () => {
  assert.doesNotThrow(()=>requireTrustedWrite({headers:{origin:'http://127.0.0.1:5173','x-bp-request':'1'}}));
  for(const headers of [{},{origin:'https://example.invalid','x-bp-request':'1'},{origin:'http://127.0.0.1:5173'}]) assert.throws(()=>requireTrustedWrite({headers}),e=>e.getStatus()===403);
});
