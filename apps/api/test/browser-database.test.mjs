// New customers, suppliers and products entered in a real browser, over a link
// that loses answers, never delivers, or delivers late.
// Skipped unless BP_BROWSER names a Chrome or Edge program. Build the web app first:
//
//   npm run build -w @bp/web
//   $env:BP_BROWSER = 'C:/Program Files/Google/Chrome/Application/chrome.exe'; npm run test:db:isolated -w @bp/api -- browser
//
// The browser runs hidden with its own empty profile, which is deleted again.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { extname, join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { password, withLive } from './live-harness.mjs';

const { BP_BROWSER: program, BP_API_DIR: api = process.cwd() } = process.env;
const dist = join(api, '../web/dist'), site = 'http://127.0.0.1:4173';
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png' };

/// Serves the built app and passes its API calls on. `link.fault` decides what
/// happens to a creation: 'lost' delivers it but drops the answer, 'blocked'
/// drops it (kept in `held`), 'gateway' delivers it but answers 502.
async function openLink(live) {
  const link = { fault: undefined, sent: [], held: [] };
  const server = createServer(async (req, res) => {
    const path = req.url.split('?')[0];
    if (!path.startsWith('/api/')) {
      const file = join(dist, path), found = extname(path) && existsSync(file) ? file : join(dist, 'index.html');
      res.writeHead(200, { 'Content-Type': types[extname(found)] ?? 'application/octet-stream' }).end(readFileSync(found));
      return;
    }
    const chunks = []; for await (const chunk of req) chunks.push(chunk);
    const body = Buffer.concat(chunks), { host, connection, 'content-length': length, ...headers } = req.headers;
    const forward = () => fetch(live.base + req.url.slice('/api/v1'.length), { method: req.method, headers, body: body.length ? body : undefined });
    const creation = req.method === 'POST' && /^\/api\/v1\/(customers|suppliers|products)$/.test(path);
    if (creation) link.sent.push(body.toString());
    if (creation && link.fault === 'blocked') { link.held.push(forward); req.socket.destroy(); return; }
    const reply = await forward(), text = Buffer.from(await reply.arrayBuffer());
    if (creation && link.fault === 'lost') { req.socket.destroy(); return; }
    if (creation && link.fault === 'gateway') { res.writeHead(502, { 'Content-Type': 'text/html' }).end('<h1>Bad gateway</h1>'); return; }
    const out = { 'Content-Type': reply.headers.get('content-type') ?? 'text/plain' }, cookies = reply.headers.getSetCookie();
    if (cookies.length) out['Set-Cookie'] = cookies;
    res.writeHead(reply.status, out).end(reply.status === 204 ? undefined : text);
  });
  server.listen(4173, '127.0.0.1'); await once(server, 'listening');
  link.close = () => { server.closeAllConnections(); server.close(); };
  return link;
}

/// A page driven with real key and mouse events over the DevTools protocol.
async function openBrowser() {
  const profile = mkdtempSync(join(tmpdir(), 'bp-browser-'));
  const child = spawn(program, ['--headless=new', '--remote-debugging-port=0', '--user-data-dir=' + profile,
    '--no-first-run', '--no-default-browser-check', '--disable-extensions', '--window-size=1280,1000', 'about:blank'], { stdio: 'ignore' });
  const exited = once(child, 'exit');
  const close = async () => { child.kill(); await exited; await sleep(300); rmSync(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 }); };
  try {
    const portFile = join(profile, 'DevToolsActivePort');
    for (let i = 0; !existsSync(portFile) || !readFileSync(portFile, 'utf8').includes('\n'); i++) { assert.ok(i < 150, 'browser did not start'); await sleep(100); }
    const port = readFileSync(portFile, 'utf8').split('\n')[0];
    const target = (await (await fetch(`http://127.0.0.1:${port}/json`)).json()).find(entry => entry.type === 'page');
    const socket = new WebSocket(target.webSocketDebuggerUrl); await once(socket, 'open');
    const calls = new Map(), errors = []; let next = 0;
    socket.addEventListener('message', event => {
      const { id, result, error, method, params } = JSON.parse(event.data);
      if (method === 'Runtime.exceptionThrown') errors.push(params.exceptionDetails.exception?.description ?? params.exceptionDetails.text);
      if (id) { const call = calls.get(id); calls.delete(id); if (error) call.reject(new Error(error.message)); else call.resolve(result); }
    });
    const cdp = (method, params = {}) => new Promise((resolve, reject) => { calls.set(++next, { resolve, reject }); socket.send(JSON.stringify({ id: next, method, params })); });
    await cdp('Page.enable'); await cdp('Runtime.enable');
    const read = async code => (await cdp('Runtime.evaluate', { expression: code, returnByValue: true })).result.value;
    const text = () => read('document.body?.innerText ?? ""');
    const until = async (check, what) => {
      for (let i = 0; i < 100; i++) { const value = await check().catch(() => undefined); if (value) return value; await sleep(100); }
      assert.fail(`never saw ${what}; the page says: ${(await text()).slice(-900)}`);
    };
    const sees = words => until(async () => (await text()).includes(words), words);
    const middle = expression => read(`(() => { const e = ${expression}; if (!e || e.matches(':disabled')) return null; e.scrollIntoView({block:'center'});
      const r = e.getBoundingClientRect(); return r.width ? {x:r.x+r.width/2,y:r.y+r.height/2} : null; })()`);
    const press = async (expression, what, clicks = 1) => {
      const point = await until(() => middle(expression), what);
      for (let n = 1; n <= clicks; n++) for (const type of ['mousePressed', 'mouseReleased']) await cdp('Input.dispatchMouseEvent', { type, ...point, button: 'left', clickCount: n });
    };
    const named = (tags, label) => `[...document.querySelectorAll('dialog[open] ${tags},${tags}')].find(e => e.innerText.trim() === ${JSON.stringify(label)})`;
    return { errors, close, read, text, sees, until,
      open: async path => { await cdp('Page.navigate', { url: site + path }); },
      button: (label, clicks) => press(named('button', label), 'button ' + label, clicks),
      link: label => press(named('a', label), 'link ' + label),
      type: async (label, value) => {
        const field = `[...document.querySelectorAll('label')].find(l => l.innerText.startsWith(${JSON.stringify(label)}))?.control`;
        await press(field, 'field ' + label);
        await read(`${field}.select()`); await cdp('Input.insertText', { text: value });
        assert.equal(await read(`${field}.value`), value);
      },
      locked: () => read(`document.querySelector('form fieldset').disabled`) };
  } catch (error) { await close(); throw error; }
}

test('records created in a real browser are never duplicated', { skip: !program && 'set BP_BROWSER', timeout: 170000 }, () => withLive(async live => {
  const owner = await live.user('SUPER_ADMIN'); await live.signIn(owner, 'native');
  const link = await openLink(live); let page;
  const unconfirmed = 'Save could not be confirmed. Retry the same submission';
  const count = (kind, name) => live.db[kind.slice(0, -1)].count({ where: { name } });
  const step = name => console.log('✔ browser: ' + name);
  const fill = async (kind, name) => { await page.open(`/${kind}/new`); await page.type('Name', name); if (kind === 'products') await page.type('Selling price', '125.50'); };
  try {
    page = await openBrowser();
    await page.open('/');
    await page.type('Email address', owner.email); await page.type('Password', password); await page.button('Sign in');
    await page.sees('Verify your identity');
    await live.db.appUser.updateMany({ data: { mfaLastStep: 0n } });
    await page.type('Authenticator code', live.code(owner)); await page.button('Verify code');
    await page.sees('Dashboard'); step('signed in');

    for (const kind of ['customers', 'suppliers', 'products']) {
      const name = 'Once ' + kind; link.sent = [];
      await fill(kind, name); link.fault = 'lost';
      await page.button('Create record', 2);
      await page.sees(unconfirmed);
      assert.equal(await count(kind, name), 1, 'recorded, though the browser was not told');
      assert.equal(await page.locked(), true, 'what is sent again cannot be edited');
      link.fault = 'gateway'; await page.button('Create record'); await page.until(async () => link.sent.length > 1 && !(await page.text()).includes('Saving'), 'an answer'); await page.sees(unconfirmed);
      link.fault = undefined; await page.button('Create record');
      await page.sees('Record created.');
      const [{ id }] = await live.db[kind.slice(0, -1)].findMany({ where: { name } });
      assert.equal(await page.read('location.pathname'), `/${kind}/${id}`, 'opens the first record');
      assert.equal(await count(kind, name), 1);
      assert.equal(new Set(link.sent).size, 1, 'the identical request each time');
      assert.equal((await page.text()).includes('not confirmed'), false);
      step(kind + ' retried after lost answers: one record');
    }

    for (const kind of ['customers', 'suppliers', 'products']) {
      const name = 'Reloaded ' + kind;
      await fill(kind, name); link.fault = 'lost'; await page.button('Create record'); await page.sees(unconfirmed);
      await page.open('/unconfirmed'); await page.sees(`New ${kind.slice(0, -1)} ${name}`);
      link.fault = undefined; await page.button('Finish'); await page.sees('is saved.');
      assert.equal(await count(kind, name), 1); step(kind + ' finished after a reload: one record');
    }

    await fill('customers', 'Undelivered'); link.fault = 'blocked'; await page.button('Create record'); await page.sees(unconfirmed);
    assert.equal(await count('customers', 'Undelivered'), 0);
    link.fault = undefined; await page.button('Create record'); await page.sees('Record created.');
    for (const arrive of link.held.splice(0)) assert.equal((await arrive()).status, 201, 'a late copy is answered with the same record');
    assert.equal(await count('customers', 'Undelivered'), 1); step('a request that never arrived is created on retry, once');

    await fill('customers', 'Delayed'); link.fault = 'blocked'; await page.button('Create record'); await page.sees(unconfirmed);
    link.fault = undefined; await page.open('/unconfirmed'); await page.button('Discard');
    await page.until(() => page.read(`Boolean(document.querySelector('dialog[open]'))`), 'the question');
    await page.read(`[...document.querySelectorAll('dialog[open] button')].at(-1).focus()`);
    await page.read(`document.activeElement.click()`); await page.sees('Entry discarded.');
    await fill('customers', 'Delayed'); await page.button('Create record'); await page.sees('Record created.');
    for (const arrive of link.held.splice(0)) assert.equal((await arrive()).status, 409);
    assert.equal(await count('customers', 'Delayed'), 1); step('a discarded entry arriving late is refused');

    await fill('customers', 'Delayed'); await page.button('Create record'); await page.sees('Record created.');
    assert.equal(await count('customers', 'Delayed'), 2, 'names may repeat when the user means it');
    await page.link('Edit record'); await page.type('City', 'Lahore'); await page.button('Save changes'); await page.sees('Changes saved.');
    assert.equal(await live.db.customer.count({ where: { city: 'Lahore' } }), 1); step('same name on purpose, and editing, still work');
    assert.deepEqual(page.errors, []);
  } finally { await page?.close(); link.close(); }
}));
