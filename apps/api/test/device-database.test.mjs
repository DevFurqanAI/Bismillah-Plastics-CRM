// The factory month finished by touch on a running Android device or emulator.
// Skipped unless BP_DEVICE names one. Build the app first:
//
//   cd apps/mobile
//   flutter build apk --debug -P deviceTest=true --target integration_test/device_test.dart --dart-define=API_BASE_URL=http://127.0.0.1:4010/api/v1
//   $env:BP_DEVICE = 'emulator-5554'; npm run test:db:isolated -w @bp/api -- device
//
// With that setting it is an app of its own, removed again at the end. The CRM
// app already on the device, and its data, are not touched.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { join } from 'node:path';
import { password, withLive } from './live-harness.mjs';
import { expected, play } from './acceptance.mjs';

const { BP_DEVICE: device, BP_API_DIR: api = process.cwd(), ADB = 'adb' } = process.env;
const app = 'com.bismillahplastics.crm.devicetest';
const adb = (...args) => {
  const result = spawnSync(ADB, ['-s', device, ...args], { encoding: 'utf8', maxBuffer: 1e8 });
  assert.equal(result.status, 0, args[0] + ': ' + result.stdout + result.stderr);
  return result.stdout;
};

test('a working day on a real Android system', { skip: !device && 'set BP_DEVICE', timeout: 600000 }, () => withLive(async live => {
  const owner = await live.user('SUPER_ADMIN'), web = live.as(await live.signIn(owner, 'web'));
  await play(web, live.as(await live.signIn(owner, 'native')));
  let lose = false, down = false, finish;
  const done = new Promise(resolve => { finish = resolve; });
  const lost = [];
  // Stands between the phone and the server, and can fail like a bad link.
  const link = createServer(async (request, response) => {
    const chunks = []; for await (const chunk of request) chunks.push(chunk);
    const [, what, detail = ''] = /^\/_(\w+)\??(.*)$/.exec(request.url) ?? [];
    if (what) {
      if (what === 'lose') lose = true;
      if (what === 'down') down = true;
      if (what === 'up') down = false;
      if (what === 'log') console.log('✔ device: ' + decodeURIComponent(detail));
      if (what === 'back') {
        // Android's first Back only puts the keyboard away.
        const typing = () => /mInputShown=true/.test(adb('shell', 'dumpsys', 'input_method'));
        // It may still be opening, just after something was typed.
        for (let i = 0; i < 30 && !typing(); i++) await new Promise(resolve => setTimeout(resolve, 100));
        if (typing()) {
          adb('shell', 'input', 'keyevent', '4');
          for (let i = 0; i < 20 && typing(); i++) await new Promise(resolve => setTimeout(resolve, 100));
          console.log('✔ device: Back put the keyboard away');
        }
        adb('shell', 'input', 'keyevent', '4');
      }
      if (what === 'share') {
        // Whether Android's own share sheet came up, then puts it away.
        // Focus, not only being on top: a Back pressed too early goes to the app.
        const open = () => /mCurrentFocus=.*(Chooser|Resolver)Activity/.test(adb('shell', 'dumpsys', 'window'));
        for (let i = 0; i < 50 && !open(); i++) await new Promise(resolve => setTimeout(resolve, 200));
        const shown = open();
        if (shown) adb('shell', 'input', 'keyevent', '4');
        for (let i = 0; i < 50 && open(); i++) await new Promise(resolve => setTimeout(resolve, 200));
        return response.end(!shown ? 'missing' : open() ? 'stuck' : 'shown');
      }
      if (what === 'done') finish(decodeURIComponent(detail));
      if (what === 'code') await live.db.appUser.updateMany({ where: { id: owner.id }, data: { mfaLastStep: 0n } });
      return response.end({ email: owner.email, password, code: what === 'code' ? live.code(owner) : '' }[what] ?? 'ok');
    }
    if (down) return request.socket.destroy();
    const { host: _host, connection: _connection, 'content-length': _length, ...headers } = request.headers;
    const reply = await fetch(live.base.replace('/api/v1', '') + request.url, { method: request.method, headers, body: chunks.length ? Buffer.concat(chunks) : undefined });
    const body = Buffer.from(await reply.arrayBuffer());
    if (lose && request.method === 'POST') { lose = false; lost.push([request.url, reply.status]); return request.socket.destroy(); }
    response.writeHead(reply.status, { 'Content-Type': reply.headers.get('content-type') ?? 'application/json' });
    response.end(body);
  });
  await new Promise(resolve => link.listen(4010, '127.0.0.1', resolve));
  try {
    const built = JSON.parse(readFileSync(join(api, '../mobile/build/app/outputs/apk/debug/output-metadata.json'), 'utf8'));
    assert.equal(built.applicationId, app, 'build it with -P deviceTest=true, or it would replace the real app');
    adb('install', '-r', '--user', '0', join(api, '../mobile/build/app/outputs/flutter-apk/app-debug.apk'));
    adb('shell', 'pm', 'clear', '--user', '0', app);
    adb('reverse', 'tcp:4010', 'tcp:4010');
    adb('shell', 'am', 'start', '-n', app + '/com.bismillahplastics.crm.MainActivity');
    const result = await Promise.race([done, new Promise(resolve => setTimeout(resolve, 480000, 'timed out').unref())]);
    const log = adb('logcat', '-d', '--pid=' + adb('shell', 'pidof', app).trim());
    if (result !== 'passed') console.log(log.split('\n').filter(line => / I flutter/.test(line)).slice(-60).join('\n'));
    assert.equal(result, 'passed');
    assert.deepEqual(lost, [['/api/v1/erp/transactions', 201], ['/api/v1/customers', 201]], 'recorded without the phone hearing of it');
    assert.equal(await live.db.customer.count({ where: { name: 'Once Traders' } }), 1);

    // Nothing private may reach the system log or readable preferences.
    for (const secret of [password, owner.email, 'Ravi Traders', 'Bearer ']) assert.ok(!log.includes(secret), 'the device log contains ' + secret);
    const stored = adb('shell', 'run-as', app, 'sh', '-c', "'cat shared_prefs/*.xml 2>/dev/null; true'");
    for (const secret of [password, owner.email, 'Electricity', 'Ravi']) assert.ok(!stored.includes(secret), 'preferences contain ' + secret);

    assert.equal((await web('/finished-stock?search=Water')).data[0].stock.quantity, expected.stock['Water can 19L'] + 10);
    const { data } = await web('/erp/reports/summary');
    for (const [name, figure] of Object.entries(expected.financial)) assert.equal(Number(data.financial[name]), figure, name);
    for (const [name, figure] of Object.entries(expected.positions)) assert.equal(Number(data.positions[name]), figure, name);
  } finally {
    link.closeAllConnections(); link.close();
    spawnSync(ADB, ['-s', device, 'reverse', '--remove', 'tcp:4010']);
    spawnSync(ADB, ['-s', device, 'uninstall', app]);
  }
}));
