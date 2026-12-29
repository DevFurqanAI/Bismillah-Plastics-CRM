import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { discard, finish, keptOnDevice, openJournal, provesUnsaved, unconfirmed } from '../src/app/submissions.ts';
import { createMaster } from '../src/features/masters/create-master.ts';
import { resource } from '../src/features/erp/api.ts';
import { BusinessError, onAccessStale } from '../src/features/masters/master-api.ts';
import { loadSession, request, AuthError } from '../src/features/auth/auth-api.ts';
import { formatPkr } from '../src/features/masters/master-model.ts';

const store = new Map();
globalThis.localStorage = {getItem:k=>store.get(k)??null,setItem:(k,v)=>void store.set(k,v),removeItem:k=>void store.delete(k)};
const failure = (status, code) => Response.json({error:{code,message:code}}, {status});
const saved = () => Response.json({data:{id:'r'}}, {status:201});
let sent = [];
const answer = reply => {sent=[];globalThis.fetch=async (url, init) => {sent.push({url, body:init.body, stored:store.get('bp-unconfirmed:a')});return reply(url,init);};};
const lost = () => {throw new Error('offline');};
const pay = id => resource('/sales/receipts', 'POST', {requestId:id, amount:'20.00', date:'2026-12-27'});
const fresh = () => {store.clear();openJournal();openJournal('a');};

test('a posting whose answer was lost is finished with the same key and body', async () => {
  fresh();
  answer(lost);
  await assert.rejects(pay('k1'));
  assert.ok(sent[0].stored.includes('k1'), 'written down before it was sent');
  const first = sent[0].body;
  assert.equal(unconfirmed()[0].label, 'Invoice payment of PKR 20.00 dated 27 Dec 2026');
  // As after a reload: nothing but storage carries over.
  openJournal();openJournal('a');
  answer(saved);
  await finish(unconfirmed()[0]);
  assert.equal(sent[0].body, first);
  assert.equal(unconfirmed().length, 0);
  assert.equal(store.size, 0);
});
test('an entry belongs to the account that made it', async () => {
  fresh();
  answer(() => failure(401, 'UNAUTHORIZED'));
  await assert.rejects(pay('k1'));
  openJournal('b');
  assert.equal(unconfirmed().length, 0);
  openJournal('a');
  assert.equal(unconfirmed().length, 1);
});
test('only an answer that proves nothing was saved releases the key', async () => {
  for (const [status, code, first, repeated] of [
    [400,'VALIDATION_ERROR',true,true],[404,'NOT_FOUND',true,true],[409,'INSUFFICIENT_STOCK',true,true],[403,'FORBIDDEN',true,false],
    [401,'UNAUTHORIZED',false,false],[408,'REQUEST_TIMEOUT',false,false],[429,'RATE_LIMITED',false,false],[409,'TRANSACTION_CONFLICT',false,false],
    [500,'INTERNAL_ERROR',false,false],[503,'DATABASE_UNAVAILABLE',false,false],[0,'',false,false],[404,'',false,false],
  ]) {
    const error = new BusinessError(status, 'x', {}, code);
    assert.deepEqual([provesUnsaved(error,false), provesUnsaved(error,true)], [first,repeated], status+' '+code);
    if (!status) continue;
    fresh();
    answer(() => code ? failure(status, code) : new Response('proxy page', {status}));
    await assert.rejects(pay('k'));
    assert.equal(unconfirmed().length, first ? 0 : 1, status+' '+code);
  }
  fresh();
  answer(() => Response.json({ok:true}));
  await assert.rejects(pay('k'));
  assert.equal(unconfirmed().length, 1, 'an unreadable success is not a success');
});
test('discarding has the server refuse the entry and keeps it when that fails', async () => {
  for (const committed of [true,false]) {
    fresh();
    answer(lost);
    await assert.rejects(pay('k'));
    answer((url,init) => url.endsWith('/erp/requests/discard')&&init.method==='POST'&&init.body==='{"requestId":"k"}' ? Response.json({data:{committed,resultId:committed?'r':null}}) : failure(500,'INTERNAL_ERROR'));
    assert.equal(await discard(unconfirmed()[0]), !committed);
    assert.equal(unconfirmed().length, 0);
  }
  answer(lost);
  await assert.rejects(pay('k'));
  await assert.rejects(discard(unconfirmed()[0]));
  assert.equal(unconfirmed().length, 1);
  answer(() => failure(404,'NOT_FOUND'));
  await assert.rejects(discard(unconfirmed()[0]));
  assert.equal(unconfirmed().length, 1, 'no promise from the server, so it stays');
});
test('a refused retry does not trust that the first try is dead', async () => {
  for (const [reply, left] of [[() => Response.json({data:{committed:false,resultId:null}}),0], [lost,1]]) {
    fresh();
    answer(lost);
    await assert.rejects(pay('k'));
    answer(url => url.endsWith('/discard') ? reply() : failure(409,'INSUFFICIENT_FUNDS'));
    await assert.rejects(finish(unconfirmed()[0]), e => provesUnsaved(e,true)===(left===0));
    assert.equal(unconfirmed().length, left);
  }
  // The first try got in between the refusal and the question.
  fresh();
  answer(lost);
  await assert.rejects(pay('k'));
  let asked = false;
  answer(url => {
    if (url.endsWith('/discard')) {asked = true;return Response.json({data:{committed:true,resultId:'r'}});}
    return asked ? Response.json({data:{id:'r',productId:'p'}}) : failure(409,'INSUFFICIENT_FUNDS');
  });
  assert.deepEqual(await finish(unconfirmed()[0]), {data:{id:'r',productId:'p'}});
  assert.equal(unconfirmed().length, 0);
});
test('a browser without storage still retries the same request', async () => {
  fresh();
  const {setItem} = localStorage;
  localStorage.setItem = () => {throw new Error('full');};
  try {
    answer(lost);
    await assert.rejects(pay('k'));
    assert.equal(keptOnDevice(), false, 'the page must not promise to keep it');
    const first = sent[0].body;
    answer(saved);
    await finish(unconfirmed()[0]);
    assert.equal(sent[0].body, first);
    assert.equal(unconfirmed().length, 0);
    // Storage that comes back is used again, for the older entry too.
    answer(lost);
    await assert.rejects(pay('k1'));
    localStorage.setItem = setItem;
    await assert.rejects(pay('k2'));
    assert.equal(keptOnDevice(), true);
    openJournal();openJournal('a');
    assert.deepEqual(unconfirmed().map(item => item.requestId), ['k1','k2']);
  } finally {localStorage.setItem = setItem;}
});
test('an account with an administrator’s password loads without permissions', async () => {
  const data = {id:'i',email:'e',displayName:'d',role:'OWNER',isActive:true,mustChangePassword:true};
  answer(url => url.endsWith('/auth/me') ? Response.json({data,expiresAt:'2099-01-01T00:00:00Z'}) : failure(403,'PASSWORD_CHANGE_REQUIRED'));
  const session = await loadSession();
  assert.equal(session.identity.data.mustChangePassword, true);
  assert.deepEqual(session.access.permissions, []);
  answer(() => failure(401,'INVALID_MFA'));
  await assert.rejects(request('/auth/password/change', {}), e => e instanceof AuthError && e.code==='INVALID_MFA');
});
test('losing access is reported at once, an ordinary refusal is not', async () => {
  let told = 0;
  onAccessStale(() => {told++;});
  for (const [status, code, expected] of [[409,'CONFLICT',0],[403,'FORBIDDEN',0],[403,'ACCESS_CHANGED',1],[401,'UNAUTHORIZED',2]]) {
    answer(() => failure(status, code));
    await assert.rejects(resource('/x'));
    assert.equal(told, expected, code);
  }
  onAccessStale(() => {});
});
test('money reads the same as on the phone', () => {
  const shared = JSON.parse(readFileSync(new URL('../../../fixtures/money.json', import.meta.url), 'utf8'));
  for (const [wire, shown] of Object.entries(shared.shown)) assert.equal(formatPkr(wire), shown);
  for (const bad of shared.refused) assert.equal(formatPkr(bad), shared.unavailable, JSON.stringify(bad));
});
test('a new customer, supplier or product whose answer was lost is the same request again', async () => {
  const id = '00000000-0000-4000-8000-000000000001', row = {id,name:'Once',notes:'',size:'',lowStockThreshold:null,sellingPrice:'1',costPrice:null,contactName:'',phone:'',
    email:'',address:'',city:'',revision:1,isActive:true,createdAt:'2026-12-27T00:00:00Z',updatedAt:'2026-12-27T00:00:00Z'};
  for (const [kind, label] of [['customers','New customer Once'],['suppliers','New supplier Once'],['products','New product Once']]) {
    fresh();
    const body = {name:'Once',requestId:'k'};
    answer(lost);
    await assert.rejects(createMaster(kind,body), e => !provesUnsaved(e,false));
    assert.equal(sent[0].url, '/api/v1/'+kind);
    const first = sent[0].body;
    assert.equal(unconfirmed()[0].label, label);
    openJournal();openJournal('a');
    // A server fault or a proxy page proves nothing either.
    for (const reply of [() => failure(500,'INTERNAL_ERROR'), () => new Response('busy',{status:502})]) {
      answer(reply);
      await assert.rejects(createMaster(kind,body));
      assert.equal(sent[0].body, first);
      assert.equal(unconfirmed().length, 1);
    }
    answer(() => Response.json({data:row},{status:201}));
    assert.equal((await createMaster(kind,body)).id, id);
    assert.equal(sent[0].body, first);
    assert.equal(unconfirmed().length, 0);
    answer(() => failure(400,'VALIDATION_ERROR'));
    await assert.rejects(createMaster(kind,{...body,requestId:'k2'}), e => provesUnsaved(e,false));
    assert.equal(unconfirmed().length, 0, 'a refused form can be corrected');
  }
});
test('returns and allocations are named in the list of unconfirmed entries', async () => {
  for (const [path, label] of [['/sales/invoices/i/returns','Return of goods dated 27 Dec 2026'], ['/erp/allocations','Allocation of a payment dated 27 Dec 2026'], ['/erp/allocations/a/release','Removal of an allocation dated 27 Dec 2026']]) {
    fresh();
    answer(lost);
    await assert.rejects(resource(path, 'POST', {requestId:'k', date:'2026-12-27'}));
    assert.equal(unconfirmed()[0].label, label);
  }
});
test('a new account, employee or category is named in the list of unconfirmed entries', async () => {
  for (const [register, label] of [['accounts','New account Till'], ['employees','New employee Till'], ['expense-categories','New expense category Till']]) {
    fresh();
    answer(lost);
    await assert.rejects(resource('/erp/registers/'+register, 'POST', {requestId:'k', name:'Till'}));
    assert.equal(unconfirmed()[0].label, label);
    const first = sent[0].body;
    answer(saved);
    await finish(unconfirmed()[0]);
    assert.equal(sent[0].body, first);
  }
});
