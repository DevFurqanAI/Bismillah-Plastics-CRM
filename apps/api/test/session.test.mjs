import { test } from 'node:test';
import assert from 'node:assert/strict';
import { LoginLimiter, newToken, tokenHash, readSessionCookie, requireTrustedWrite, writeSessionCookie } from '../dist/auth/session.js';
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

/// Captures the Set-Cookie header a mode would emit.
function cookieFor(env) {
  const saved = {NODE_ENV: process.env.NODE_ENV, DATABASE_URL: process.env.DATABASE_URL, ALLOWED_ORIGINS: process.env.ALLOWED_ORIGINS};
  Object.assign(process.env, env);
  try {
    let header;
    writeSessionCookie({setHeader: (_name, value) => {header = value;}}, newToken());
    return header;
  } finally {
    for (const [key, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[key]; else process.env[key] = value;
    }
  }
}

test('the session cookie carries Secure in production and never relaxes SameSite', () => {
  const local = cookieFor({NODE_ENV: 'development'});
  assert.match(local, /^bp_dev_session=/);
  assert.match(local, /HttpOnly/);
  assert.match(local, /SameSite=Strict/);
  // Loopback development is plain HTTP; Secure there would stop the cookie
  // being stored at all.
  assert.doesNotMatch(local, /Secure/);

  const deployed = cookieFor({NODE_ENV: 'production',
    DATABASE_URL: 'postgresql://user:pass@db.example.com:5432/app?schema=public',
    ALLOWED_ORIGINS: 'https://app.example.com'});
  // Served over the internet: without Secure the browser would send this
  // credential over plain HTTP to anyone who could downgrade the connection.
  assert.match(deployed, /; Secure;/);
  assert.match(deployed, /HttpOnly/);
  // Splitting the web app and API across origins would force SameSite=None and
  // throw away the CSRF defence. The deployment keeps them same-origin instead,
  // so Strict must survive into production.
  assert.match(deployed, /SameSite=Strict/);
  assert.doesNotMatch(deployed, /SameSite=(None|Lax)/);
  assert.doesNotMatch(deployed, /bp_dev_session/);
});
