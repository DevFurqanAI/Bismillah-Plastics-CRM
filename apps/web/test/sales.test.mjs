import test from 'node:test';
import assert from 'node:assert/strict';
import {todayKarachi,cents,decimal,quantity,invoiceAmounts,invoicePayload,balance} from '../src/features/sales/sales-model.ts';
import {getInvoice,postInvoice,listStocks,getPrice} from '../src/features/sales/sales-api.ts';
import {navigation,pageLabel} from '../src/app/navigation.ts';
const draft={customerId:'customer',date:'2026-12-25',notes:' example ',lines:[{productId:'a',quantity:'3',rate:'0.10'},{productId:'b',quantity:'7',rate:'1.21'}],received:'0.30',accountId:'account',discount:'0',charges:'0',draft:false};
test('sales draft uses exact minor units and excludes payment account on credit invoices',()=>{
 assert.deepEqual(invoiceAmounts(draft.lines,draft.received),{subtotal:'8.77',total:'8.77',received:'0.30',balance:'8.47'});assert.equal(balance('8.77','0.3'),'8.47');
 const p=invoicePayload(draft,'key');assert.equal(p.requestId,'key');assert.equal(p.notes,'example');assert.equal(p.accountId,'account');assert.equal(p.lines[0].quantity,3);assert.equal('accountId' in invoicePayload({...draft,received:'0'},'key'),false);
});
test('invalid money, duplicate products, unsafe quantities and overpayment are rejected',()=>{
 for(const x of ['-1','1.001','1e2','1000000000000',''])assert.throws(()=>cents(x));for(const x of ['0','-1','1.5','1000001'])assert.throws(()=>quantity(x));assert.throws(()=>decimal(100000000000000n));assert.throws(()=>invoiceAmounts(draft.lines,'8.78'));assert.throws(()=>invoiceAmounts([draft.lines[0],draft.lines[0]],'0'));assert.throws(()=>invoiceAmounts([{productId:'a',quantity:'1',rate:'0'}],'0'));
});
test('business date follows Karachi midnight and sales navigation checks permissions',()=>{
 assert.equal(todayKarachi(new Date('2026-12-25T19:00:00Z')),'2026-12-26');const access={role:'OWNER',permissions:['sales.read','stock.read']};assert.ok(navigation(access).some(x=>x.path==='/sales'));assert.equal(pageLabel('/sales/invoices/123',access),'Invoices');assert.equal(pageLabel('/finished-stock/opening',access),'Inventory');assert.equal(navigation({role:'UNKNOWN',permissions:access.permissions}).some(x=>x.path==='/sales'),false);
});
test('transaction API preserves request keys, sends CSRF, rejects malformed data and does not auto-retry',async()=>{
 const old=globalThis.fetch;let calls=[];const invoice={id:'id',number:1,customerId:'customer',state:'POSTED',customerName:'Customer',date:'2026-12-25',total:'8.77',received:'0.3',notes:'',lines:[],receipts:[],returns:[],allocations:[],credited:'0'};
 try{globalThis.fetch=async(url,init)=>{calls.push({url,init});return Response.json({data:invoice});};const payload=invoicePayload(draft,'key');assert.equal((await postInvoice(payload)).id,'id');assert.equal((await getInvoice('id')).total,'8.77');assert.equal(calls[0].init.credentials,'same-origin');assert.equal(calls[0].init.headers['X-BP-Request'],'1');assert.equal(JSON.parse(calls[0].init.body).requestId,'key');
 globalThis.fetch=async()=>Response.json({data:{...invoice,total:8.77}});await assert.rejects(getInvoice('id'));
 globalThis.fetch=async()=>Response.json({data:null});assert.equal(await getPrice('c','p'),null);
 globalThis.fetch=async()=>Response.json({data:[],meta:{page:1,pageSize:20,total:0,totalPages:0}});assert.equal((await listStocks(1,20)).data.length,0);
 let n=0;globalThis.fetch=async()=>{n++;throw new Error('offline');};await assert.rejects(postInvoice(payload),e=>e.status===0);assert.equal(n,1);
 }finally{globalThis.fetch=old;}
});
