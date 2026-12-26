import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {invoiceTotal,receiptBalance} from '../dist/sales/sales-math.js';
import {invoiceSchema,priceSchema,stockSchema,receiptSchema} from '../dist/sales/sales.schemas.js';
import {businessDateAt} from '../dist/common/utils/business-date.js';
import {hasPermissions} from '../dist/auth/access-policy.js';
import {createApp} from '../dist/app.js';
const customerId=randomUUID(),productId=randomUUID(),requestId=randomUUID(),date=businessDateAt(new Date());
const invoice={customerId,requestId,date,lines:[{productId,quantity:3,rate:'0.10'}],received:'0'};
test('exact invoice and receipt arithmetic rejects rounding, overflow and overpayment',()=>{
 assert.equal(invoiceTotal([{quantity:3,rate:'0.10'},{quantity:7,rate:'1.21'}]),'8.77');assert.equal(receiptBalance('8.77','0.30'),'8.47');
 for(const lines of [[],[{quantity:0,rate:'1'}],[{quantity:1.1,rate:'1'}],[{quantity:1,rate:'0'}],[{quantity:2,rate:'999999999999.99'}],[{quantity:1,rate:'1.001'}]])assert.throws(()=>invoiceTotal(lines));
 assert.throws(()=>receiptBalance('10','10.01'));
});
test('strict transaction schemas normalize amounts, reject invalid dates, duplicate products and extra fields',()=>{
 assert.equal(invoiceSchema.parse(invoice).lines[0].rate,'0.10');assert.equal(invoiceSchema.parse(invoice).received,'0.00');
 for(const v of [{...invoice,lines:[...invoice.lines,...invoice.lines]},{...invoice,received:'1'},{...invoice,method:'BANK'},{...invoice,received:'0.01'},{...invoice,received:'x'},{...invoice,lines:[{productId,quantity:1,rate:'bad'}]},{...invoice,received:'1',method:'CASH'},{...invoice,total:'0.30'},{...invoice,date:'2026-02-30'},{...invoice,date:'9999-12-31'}])assert.equal(invoiceSchema.safeParse(v).success,false);
 assert.equal(invoiceSchema.safeParse({...invoice,received:'0.1',accountId:randomUUID()}).success,true);
 assert.equal(priceSchema.safeParse({customerId,productId,rate:'0',expectedRevision:0}).success,false);
 assert.equal(stockSchema.safeParse({requestId,productId,quantity:-1,date}).success,false);
 assert.equal(receiptSchema.safeParse({requestId,invoiceId:randomUUID(),date,amount:'0',method:'CASH'}).success,false);
});
test('sales and stock permissions are explicit and existing administration stays restricted',()=>{
 for(const role of ['OWNER','SUPER_ADMIN'])assert.equal(hasPermissions(role,['sales.read','sales.write','stock.read','stock.write']),true);
 assert.equal(hasPermissions('UNKNOWN',['sales.read']),false);assert.equal(hasPermissions('OWNER',['users.read']),false);assert.equal(hasPermissions('SUPER_ADMIN',['sales.delete']),false);
});
test('sales HTTP endpoints deny anonymous access and untrusted writes',async()=>{
 const old=process.env.DATABASE_URL;delete process.env.DATABASE_URL;let app;
 try{app=await createApp();await app.listen(0,'127.0.0.1');const base=await app.getUrl()+'/api/v1';
 for(const path of ['/sales/invoices','/sales/invoices/'+requestId,'/sales/prices/'+customerId,'/sales/prices/'+customerId+'/'+productId,'/sales/ledger/'+customerId,'/finished-stock','/finished-stock/'+productId+'/movements'])assert.equal((await fetch(base+path)).status,401);
 for(const [path,method] of [['/sales/invoices','POST'],['/sales/receipts','POST'],['/sales/prices','PUT'],['/finished-stock/opening','POST']]){
  assert.equal((await fetch(base+path,{method,headers:{'Content-Type':'application/json'},body:'{}'})).status,403);
  assert.equal((await fetch(base+path,{method,headers:{Origin:'http://127.0.0.1:5173','X-BP-Request':'1','Content-Type':'application/json'},body:'{}'})).status,401);
 }
 }finally{try{await app?.close();}finally{if(old===undefined)delete process.env.DATABASE_URL;else process.env.DATABASE_URL=old;}}
});
