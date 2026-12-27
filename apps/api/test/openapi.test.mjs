import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { NestFactory } from '@nestjs/core';
import { ConsoleLogger } from '@nestjs/common';
import { AppModule } from '../dist/app.module.js';
import { buildOpenApiDocument } from '../dist/app.js';

const write = method => ['post', 'put', 'patch'].includes(method);
// Operations that intentionally take no request body.
const bodyless = new Set([
  'post /api/v1/auth/logout',
  'post /api/v1/auth/session/renew',
  // Clearing an authenticator needs no input beyond the account in the path.
  'post /api/v1/erp/users/{id}/authenticator/reset',
]);
// The liveness probe is unauthenticated and returns no business error envelope.
const probes = new Set(['get /api/v1/health', 'get /api/v1/health/ready']);

async function document() {
  const old = process.env.DATABASE_URL;
  delete process.env.DATABASE_URL;
  const app = await NestFactory.create(AppModule, { abortOnError: false, logger: new ConsoleLogger({ logLevels: ['error'], json: true }) });
  try {
    app.setGlobalPrefix('api/v1');
    await app.init();
    return buildOpenApiDocument(app);
  } finally {
    await app.close();
    if (old === undefined) delete process.env.DATABASE_URL; else process.env.DATABASE_URL = old;
  }
}

test('API v1 contract: every operation is documented, authenticated and typed', async () => {
  const doc = await document();
  assert.equal(doc.openapi, '3.1.0');
  assert.deepEqual(Object.keys(doc.components.securitySchemes).sort(), ['bearer', 'session']);
  // The Android emulator reaches the development host through this loopback alias.
  assert.ok(doc.servers.some(server => server.url.includes('10.0.2.2')), 'emulator server URL must be published');
  for (const convention of ['exact decimal string', 'Asia/Karachi', 'requestId', 'X-BP-Client: native']) {
    assert.ok(doc.info.description.includes(convention), 'missing documented convention: ' + convention);
  }

  const operations = Object.entries(doc.paths).flatMap(([path, methods]) =>
    Object.entries(methods).map(([method, operation]) => ({ key: `${method} ${path}`, method, operation })));
  assert.ok(operations.length >= 60, 'expected the full business API surface');

  for (const { key, method, operation } of operations) {
    assert.ok(operation.summary, 'missing summary: ' + key);
    if (write(method) && !bodyless.has(key)) {
      const schema = operation.requestBody?.content?.['application/json']?.schema;
      assert.ok(schema, 'missing request schema: ' + key);
      assert.ok(schema.type === 'object' || Array.isArray(schema.oneOf) || Array.isArray(schema.anyOf),
        'request schema should describe an object: ' + key);
    }
    // Public auth routes issue or clear credentials and carry no security requirement.
    if (operation.security) {
      assert.deepEqual(operation.security, [{ bearer: [] }, { session: [] }],
        'protected routes must accept a cookie session or a bearer token: ' + key);
    }
    const success = Object.entries(operation.responses).find(([status]) => status.startsWith('2'));
    assert.ok(success, 'missing success response: ' + key);
    if (success[0] !== '204') {
      const describe = JSON.stringify(success[1].content?.['application/json']?.schema ?? {});
      // A bare object or an untyped array tells a client generator nothing.
      assert.ok(describe.includes('"properties"') && !/\{"type":"object"\}/.test(describe), 'response schema is not specific: ' + key);
    }
    if (probes.has(key)) continue;
    for (const status of ['400', '401', '403', '409']) {
      const error = operation.responses[status];
      assert.ok(error, `missing ${status} response: ` + key);
      const properties = error.content['application/json'].schema.properties.error.properties;
      assert.deepEqual(Object.keys(properties).sort(), ['code', 'fieldErrors', 'message', 'requestId']);
    }
  }
});

test('API v1 contract: the committed openapi-v1.json matches the running implementation', async () => {
  const doc = await document();
  const committed = JSON.parse(readFileSync(new URL('../../../openapi-v1.json', import.meta.url), 'utf8'));
  assert.deepEqual(committed, JSON.parse(JSON.stringify(doc)),
    'openapi-v1.json is stale. Run "npm run openapi:export" and commit the result.');
});

test('every part of a release carries the same version', () => {
  const root = new URL('../../../', import.meta.url), text = name => readFileSync(new URL(name, root), 'utf8');
  const version = (text('VERSION')).trim(), lock = JSON.parse(text('package-lock.json'));
  for (const name of ['package.json', 'apps/api/package.json', 'apps/web/package.json']) assert.equal(JSON.parse(text(name)).version, version, name);
  for (const name of ['', 'apps/api', 'apps/web']) assert.equal(lock.packages[name].version, version, 'package-lock ' + name);
  // The phone adds a build number, which must rise with every APK handed out.
  assert.match(text('apps/mobile/pubspec.yaml'), new RegExp('^version: ' + version.replaceAll('.', '\\.') + '\\+[1-9]\\d*\\r?$', 'm'));
});
