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
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { extname, join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { actions, password, withLive } from './live-harness.mjs';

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
  let quit;
  // Asked to quit, Chrome ends its helper processes too. Killed, it leaves them
  // holding the profile for a while, and Windows then refuses to delete it.
  const close = async () => {
    await Promise.race([quit?.().catch(() => {}), sleep(3000)]);
    await Promise.race([exited, sleep(5000)]);
    child.kill(); await exited;
    for (let i = 0; ; i++) {
      try { return rmSync(profile, { recursive: true, force: true }); } catch (error) { if (i === 40) throw error; await sleep(500); }
    }
  };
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
    socket.addEventListener('close', () => { for (const call of calls.values()) call.reject(new Error('the browser is gone')); calls.clear(); });
    quit = () => cdp('Browser.close');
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
      /// Finds a record in a picker by typing, and takes the first answer.
      pick: async (label, search, name = search, shown = name) => {
        const field = `[...document.querySelectorAll('.record-picker')].find(l => l.innerText.startsWith(${JSON.stringify(label)}))?.querySelector('input')`;
        await press(field, 'picker ' + label);
        await cdp('Input.insertText', { text: search });
        await press(`[...document.querySelectorAll('[role=option]')].find(o => o.innerText.startsWith(${JSON.stringify(name)}))`, 'choice ' + name);
        await until(async () => await read(`${field}.value`) === shown, shown + ' chosen');
      },
      choose: async (label, value) => {
        const found = await until(() => read(`(() => { const e = [...document.querySelectorAll('label')].find(l => l.innerText.startsWith(${JSON.stringify(label)}))?.querySelector('select'); if (!e) return false;
          Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(e, ${JSON.stringify(value)}); e.dispatchEvent(new Event('change', { bubbles: true })); return true; })()`), 'choice ' + label);
        assert.ok(found);
      },
      has: label => read(`[...document.querySelectorAll('.record-picker, label')].some(e => e.innerText.startsWith(${JSON.stringify(label)}))`),
      /// Kept only when BP_SHOTS names a folder, to be looked at by a person.
      shot: async name => {
        if (!process.env.BP_SHOTS) return;
        await sleep(400);
        writeFileSync(join(process.env.BP_SHOTS, name + '.png'), Buffer.from((await cdp('Page.captureScreenshot', { format: 'png', captureBeyondViewport: true })).data, 'base64'));
      },
      locked: () => read(`document.querySelector('form fieldset').disabled`) };
  } catch (error) { await close(); throw error; }
}

async function signIn(live, page, owner) {
  await page.open('/');
  await page.type('Email address', owner.email); await page.type('Password', password); await page.button('Sign in');
  await page.sees('Verify your identity');
  await live.db.appUser.updateMany({ data: { mfaLastStep: 0n } });
  await page.type('Authenticator code', live.code(owner)); await page.button('Verify code');
  await page.sees('Dashboard');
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
    await signIn(live, page, owner); step('signed in');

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
  } finally { try { await page?.close(); } finally { link.close(); } }
}));

test('materials are bought, recycled and made into separate pure and recycled cans in a real browser', { skip: !program && 'set BP_BROWSER', timeout: 170000 }, () => withLive(async live => {
  const owner = await live.user('SUPER_ADMIN'), act = actions(live.as(await live.signIn(owner, 'native')));
  const link = await openLink(live); let page;
  const step = name => console.log('✔ browser: ' + name);
  const pure = await act.material('PURE_DANA', { name: 'Lotte pure' }), market = await act.material('RECYCLED_DANA_PURCHASED', { name: 'Market dana' });
  const own = await act.material('RECYCLED_DANA_INTERNAL', { name: 'Factory dana' }), scrap = await act.material('SCRAP', { name: 'Broken cans' }), blue = await act.material('COLOUR', { name: 'Blue' });
  await act.materialOpening(scrap.id, '100'); await act.materialOpening(pure.id, '25'); await act.materialOpening(blue.id, '2');
  const supplier = await act.supplier(), left = async m => Number((await live.db.material.findUnique({ where: { id: m.id } })).quantity);
  try {
    page = await openBrowser(); await signIn(live, page, owner);
    await page.open('/products/new'); await page.type('Name', 'Water can'); await page.type('Size or capacity', '5L'); await page.type('Selling price', '120');
    await page.choose('Made from', 'PURE'); await page.shot('product-form'); await page.button('Create record'); await page.sees('Record created.');
    await page.link('Add the recycled version'); await page.sees('Made from'); await page.type('Selling price', '90'); await page.button('Create record'); await page.sees('Recycled dana'); await page.sees('Record created.');
    const cans = await live.db.product.findMany({ where: { name: 'Water can' }, orderBy: { sellingPrice: 'asc' } });
    assert.deepEqual(cans.map(can => [can.size, can.variant, Number(can.sellingPrice)]), [['5L', 'RECYCLED', 90], ['5L', 'PURE', 120]]); step('a pure and a recycled 5L can');

    await page.open('/purchases/new'); await page.pick('Supplier', supplier.name); await page.pick('Material', 'recycled', 'Market dana');
    await page.type('Quantity', '40.5'); await page.type('Rate per kg', '180'); await page.shot('purchase-form'); await page.button('Receive purchase'); await page.sees('Purchase bill saved.');
    await page.sees('7,290.00'); await page.shot('purchase-bill'); assert.equal(await left(market), 40.5); step('dana bought on credit');

    await page.open('/recycling/new'); await page.pick('Scrap used', 'Broken cans'); await page.type('Quantity of scrap', '30.25'); await page.pick('Recycled dana made', 'Factory dana');
    await page.type('Quantity of dana made', '27.125'); await page.shot('recycling-form'); await page.button('Save recycling'); await page.sees('Recycling saved.');
    assert.deepEqual([await left(scrap), await left(own)], [69.75, 27.125]); step('scrap recycled');

    await page.open('/production/new'); await page.sees('Choose the product first.');
    await page.pick('Finished product', 'recycled 5 l', 'Water can', 'Water can (Recycled)');
    await until(page, 'Recycled dana, bought'); assert.equal(await page.has('Pure dana'), false, 'pure dana is not offered for a recycled can');
    await page.type('Number of cans', '60'); await page.pick('Recycled dana, bought', 'Market dana'); await page.type('Estimated quantity of recycled dana, bought', '10.5');
    await page.pick('Recycled dana, made here', 'Factory dana'); await page.type('Estimated quantity of recycled dana, made here', '7.125');
    await page.pick('Colour', 'Blue'); await page.type('Estimated quantity of colour', '0.25'); await page.shot('production-form');
    await page.button('Save production'); await page.sees('Production saved.'); await page.shot('production-entry');
    assert.deepEqual([await left(market), await left(own), await left(blue), await left(pure)], [30, 20, 1.75, 25]); step('recycled cans from both sources');

    await page.open('/finished-stock?variant=RECYCLED&search=5l'); await page.sees('Water can'); await page.sees('60'); await page.shot('inventory');
    await page.open('/finished-stock?variant=PURE'); await page.sees('Water can'); assert.equal((await page.text()).includes('60'), false); step('stock is kept and filtered by variant');
    for (const [path, words] of [['/materials', 'Factory dana'], ['/materials/report', 'Closing'], ['/materials/' + own.id, 'Factory dana'], ['/production', 'Water can'], ['/recycling', 'Broken cans'], ['/reports', 'Business breakdowns'], ['/profit-loss', 'Profit'], ['/', 'Dashboard']]) {
      await page.open(path); await page.sees(words); await page.shot('page' + path.replace(own.id, 'one').replaceAll('/', '-'));
    }
    step('every new page opens'); assert.deepEqual(page.errors, []);
  } finally { try { await page?.close(); } finally { link.close(); } }
}));
const until = (page, label) => page.until(() => page.has(label), label);
