import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {parseEnv} from 'node:util';
import {createApp} from '../dist/app.js';
import {createDatabaseClient} from '../dist/database/database.service.js';
import {assertLocalDatabase} from '../dist/auth/bootstrap.js';
import {hashPassword} from '../dist/auth/password.js';
import {businessDateAt} from '../dist/common/utils/business-date.js';
import {completeMfa,installTestKey} from './mfa-helper.mjs';
test('live sales: prices, idempotent posting, atomic stock, snapshots, receipts, ledger and concurrent stock/receipt conflicts',async()=>{
 const url=parseEnv(readFileSync('.env.auth-test','utf8')).DATABASE_URL;assert.ok(url);assertLocalDatabase(url,'bp_crm_auth_test');
 const db=createDatabaseClient(url),old=process.env.DATABASE_URL,restoreKey=installTestKey();let app;const users=[],products=[];let customer, cash, bank;const date=businessDateAt(new Date());const password='sales-only long test password';
 try{
  assert.equal(await db.appUser.count(),0,'Test database must contain no accounts');
  for(const model of ['product','customer','saleInvoice','saleReceipt','finishedStock','stockMovement','customerPrice'])assert.equal(await db[model].count(),0,'Test database must contain no '+model+' records');
  const hash=await hashPassword(password);for(const role of ['SUPER_ADMIN','OWNER'])users.push(await db.appUser.create({data:{email:randomUUID()+'@example.invalid',displayName:'Sales test',passwordHash:hash,role}}));
  customer=await db.customer.create({data:{name:'Test customer'}});
  for(let i=0;i<2;i++)products.push(await db.product.create({data:{name:'Test product '+i,sellingPrice:'1.20'}}));
  process.env.DATABASE_URL=url;app=await createApp();await app.listen(0,'127.0.0.1');const base=await app.getUrl()+'/api/v1';const headers={Origin:'http://127.0.0.1:5173','X-BP-Request':'1','Content-Type':'application/json'};
  async function login(user){const res=await fetch(base+'/auth/login',{method:'POST',headers,body:JSON.stringify({email:user.email,password})});const {result}=await completeMfa(base+'/auth',headers,res);return result.headers.get('set-cookie').split(';')[0];}
  const admin=await login(users[0]),owner=await login(users[1]);const req=(path,method='GET',body,cookie=owner)=>fetch(base+path,{method,headers:{...headers,Cookie:cookie},...(body===undefined?{}:{body:JSON.stringify(body)})});
  async function ok(response,status){const r=await response;const j=await r.json();assert.equal(r.status,status,JSON.stringify(j));return j;}
  cash=(await ok(req('/erp/registers/accounts','POST',{name:'Test cash',kind:'CASH',openingDate:date,openingBalance:'0',requestId:randomUUID()}),201)).data;
  bank=(await ok(req('/erp/registers/accounts','POST',{name:'Test bank',kind:'BANK',openingDate:date,openingBalance:'0',requestId:randomUUID()}),201)).data;
  const [p1,p2]=products;const stock=async p=>(await db.finishedStock.findUniqueOrThrow({where:{productId:p.id}})).quantity;
  const price={customerId:customer.id,productId:p1.id,rate:'12.50',expectedRevision:0};
  assert.equal((await ok(req('/sales/prices','PUT',price),200)).data.revision,1);
  assert.equal((await req('/sales/prices','PUT',price)).status,409);
  assert.equal((await ok(req('/sales/prices','PUT',{...price,rate:'13.00',expectedRevision:1}),200)).data.revision,2);
  assert.equal((await ok(req('/sales/prices/'+customer.id+'/'+p1.id),200)).data.rate,'13');
  const opening={requestId:randomUUID(),productId:p1.id,quantity:10,date,notes:'Opening test'};
  const initial=await ok(req('/finished-stock/opening','POST',opening),201);assert.equal((await ok(req('/finished-stock/opening','POST',opening),201)).data.id,initial.data.id);assert.equal(await stock(p1),10);
  assert.equal((await req('/finished-stock/opening','POST',{...opening,requestId:randomUUID()})).status,409);
  await ok(req('/finished-stock/opening','POST',{...opening,productId:p2.id,quantity:2,requestId:randomUUID()},admin),201);
  const input={requestId:randomUUID(),customerId:customer.id,date,lines:[{productId:p1.id,quantity:3,rate:'12.75'},{productId:p2.id,quantity:1,rate:'1.10'}],received:'10.00',accountId:cash.id,notes:'Test sale'};
  // Ensure the insufficient line follows a sufficient line in lock order, so rollback is actually exercised.
  const ordered=[p1,p2].sort((a,b)=>a.id.localeCompare(b.id));const bad={...input,requestId:randomUUID(),lines:[{productId:ordered[0].id,quantity:1,rate:'1'},{productId:ordered[1].id,quantity:100,rate:'1'}],received:'0',accountId:undefined};
  assert.equal((await req('/sales/invoices','POST',bad)).status,409);assert.equal(await stock(p1),10);assert.equal(await stock(p2),2);assert.equal(await db.saleInvoice.count(),0);assert.equal(await db.saleReceipt.count(),0);
  const pair=await Promise.all([req('/sales/invoices','POST',input),req('/sales/invoices','POST',input)]);for(const r of pair)assert.equal(r.status,201);const [a,b]=await Promise.all(pair.map(r=>r.json()));assert.equal(a.data.id,b.data.id);const id=a.data.id;assert.equal(a.data.total,'39.35');assert.equal(a.data.received,'10');assert.equal(await stock(p1),7);assert.equal(await stock(p2),1);assert.equal(await db.saleInvoice.count(),1);assert.equal(await db.saleReceipt.count(),1);
  assert.equal((await req('/sales/invoices','POST',{...input,notes:'changed'})).status,409);assert.equal((await req('/sales/invoices','POST',input,admin)).status,409);
  const productEdit={name:'Renamed test product',sellingPrice:'24.00',revision:p1.revision};
  await ok(req('/products/'+p1.id,'PATCH',productEdit),200);
  assert.equal((await req('/products/'+p1.id,'PATCH',productEdit)).status,409);
  const historical=(await ok(req('/sales/invoices/'+id),200)).data;assert.equal(historical.lines.find(l=>l.productId===p1.id).productName,p1.name);assert.equal(historical.lines.find(l=>l.productId===p1.id).rate,'12.75');
  const receipt={requestId:randomUUID(),invoiceId:id,date,amount:'20.00',accountId:bank.id,notes:'Test receipt'};
  const received=await ok(req('/sales/receipts','POST',receipt),201);assert.equal((await ok(req('/sales/receipts','POST',receipt),201)).data.id,received.data.id);
  const receipts=await Promise.all([req('/sales/receipts','POST',{...receipt,requestId:randomUUID(),amount:'9.35'}),req('/sales/receipts','POST',{...receipt,requestId:randomUUID(),amount:'9.35'},admin)]);assert.deepEqual(receipts.map(r=>r.status).sort(),[201,409]);
  const ledger=await ok(req('/sales/ledger/'+customer.id+'?pageSize=2'),200);assert.equal(ledger.data[0].amount,'39.35');assert.equal(Number(ledger.balance),0);assert.equal(ledger.meta.total,4);const tail=await ok(req('/sales/ledger/'+customer.id+'?pageSize=2&page=2'),200);assert.equal(Number(tail.data.at(-1).balance),0);
  const sell=()=>({...input,requestId:randomUUID(),lines:[{productId:p1.id,quantity:7,rate:'1.10'}],received:'0',accountId:undefined});const sales=await Promise.all([req('/sales/invoices','POST',sell()),req('/sales/invoices','POST',sell(),admin)]);assert.deepEqual(sales.map(r=>r.status).sort(),[201,409]);assert.equal(await stock(p1),0);assert.equal(await db.saleInvoice.count(),2);
  assert.equal((await req('/sales/invoices/'+id,'DELETE')).status,404);
 }finally{
  try{await app?.close();}finally{restoreKey();if(old===undefined)delete process.env.DATABASE_URL;else process.env.DATABASE_URL=old;
   try{if(customer){const where={customerId:customer.id};const ids=(await db.saleInvoice.findMany({where,select:{id:true}})).map(r=>r.id);const pids=products.map(p=>p.id);await db.stockMovement.deleteMany({where:{productId:{in:pids}}});await db.saleReceipt.deleteMany({where:{invoiceId:{in:ids}}});await db.saleLine.deleteMany({where:{invoiceId:{in:ids}}});await db.saleInvoice.deleteMany({where});await db.customerPrice.deleteMany({where});await db.finishedStock.deleteMany({where:{productId:{in:pids}}});await db.product.deleteMany({where:{id:{in:pids}}});await db.customer.deleteMany({where:{id:customer.id}});}if(users.length){const ids=users.map(u=>u.id);await db.erpRequest.deleteMany({where:{actorId:{in:ids}}});await db.paymentAccount.deleteMany({where:{id:{in:[cash?.id,bank?.id].filter(Boolean)}}});await db.appUser.deleteMany({where:{id:{in:ids}}});}}finally{await db.$disconnect();}
  }
 }
});
