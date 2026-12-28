import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {totals} from '../dist/erp/posting.js';
import {costOf,formatQuantity,parseQuantity} from '../dist/common/utils/quantity.js';
import {transactionSchema,postingSchema,reversalSchema,accountSchema,employeeSchema,categorySchema} from '../dist/erp/erp.schemas.js';
import {businessDateAt} from '../dist/common/utils/business-date.js';
import {hasPermissions} from '../dist/auth/access-policy.js';
import {createApp} from '../dist/app.js';
const supplierId=randomUUID(),customerId=randomUUID(),productId=randomUUID(),accountId=randomUUID(),requestId=randomUUID(),date=businessDateAt(new Date());

test('totals() computes exact amounts and rejects impossible discounts or non-positive totals',()=>{
 assert.deepEqual(totals([1563n],'2.10','1.00'),{subtotal:'15.63',discount:'2.10',charges:'1.00',amount:'14.53'});
 assert.throws(()=>totals([100n],'2.00','0'));
 assert.throws(()=>totals([100n],'1.00','0'));
});

test('transaction schema rejects duplicate products, draft payments and mismatched payment selection',()=>{
 const purchase={kind:'PURCHASE',requestId,date,notes:'',reference:'',discount:'0',charges:'0',supplierId,
   lines:[{productId,quantity:1,rate:'1.00'}],draft:false,accountId,paid:'1.00'};
 assert.equal(transactionSchema.safeParse(purchase).success,true);
 assert.equal(transactionSchema.safeParse({...purchase,lines:[...purchase.lines,...purchase.lines]}).success,false);
 assert.equal(transactionSchema.safeParse({...purchase,draft:true}).success,false);
 assert.equal(transactionSchema.safeParse({...purchase,accountId:undefined}).success,false);
 assert.equal(transactionSchema.safeParse({...purchase,draft:true,accountId:undefined,paid:'0.00'}).success,true);
 const transfer={kind:'TRANSFER',requestId,date,notes:'',reference:'',accountId,destinationId:accountId,amount:'1.00'};
 assert.equal(transactionSchema.safeParse(transfer).success,false);
 assert.equal(transactionSchema.safeParse({...transfer,destinationId:randomUUID()}).success,true);
 const payment={kind:'CUSTOMER_PAYMENT',requestId,date,notes:'',reference:'',customerId,accountId,amount:'0'};
 assert.equal(transactionSchema.safeParse(payment).success,false);
});

test('a purchase line is a material or a service, and quantities keep three exact decimals',()=>{
 const materialId=productId,categoryId=supplierId;
 const bill=lines=>transactionSchema.safeParse({kind:'PURCHASE',requestId,date,supplierId,lines});
 const material={materialId,quantity:'12.5',rate:'1.00'};
 assert.equal(bill([material]).data.lines[0].quantity,'12.500');
 assert.equal(bill([material,{categoryId,description:'Freight',amount:'10'}]).success,true);
 assert.equal(bill([{categoryId,description:'a',amount:'1'},{categoryId,description:'b',amount:'2'}]).success,true);
 for(const quantity of ['0','0.000','-1','1.0001','1e3','01',5,''])assert.equal(bill([{...material,quantity}]).success,false,String(quantity));
 assert.equal(bill([material,material]).success,false,'one line for each material');
 assert.equal(bill([{...material,categoryId,description:'x',amount:'1'}]).success,false);
 assert.equal(bill([{categoryId,description:' ',amount:'1'}]).success,false);
 assert.deepEqual([parseQuantity('0.001'),formatQuantity(-1n),formatQuantity(parseQuantity('99999999999.999'))],[1n,'-0.001','99999999999.999']);
 assert.deepEqual([costOf(12345n,1050n),costOf(1n,100n),costOf(5n,100n)],[12962n,0n,1n],'12.345 at 10.50 is 129.6225; halves round up');
});

test('posting, reversal and register schemas validate required fields and positive amounts',()=>{
 assert.equal(postingSchema.safeParse({requestId,accountId,paid:'0.00'}).success,false);
 assert.equal(postingSchema.safeParse({requestId,paid:'0.00'}).success,true);
 assert.equal(reversalSchema.safeParse({requestId,date,notes:''}).success,false);
 assert.equal(reversalSchema.safeParse({requestId,date,notes:'Correction'}).success,true);
 assert.equal(accountSchema.safeParse({name:'Cash',kind:'CASH',openingDate:date,openingBalance:'0',requestId}).success,true);
 assert.equal(accountSchema.safeParse({name:'',kind:'CASH',openingDate:date,openingBalance:'0',requestId}).success,false);
 assert.equal(employeeSchema.safeParse({name:'Worker',joiningDate:date}).success,true);
 assert.equal(categorySchema.safeParse({name:''}).success,false);
});

test('ERP permissions are explicit and separate from master-data and sales scopes',()=>{
 for(const role of ['OWNER','SUPER_ADMIN'])assert.equal(hasPermissions(role,['erp.read','erp.write']),true);
 assert.equal(hasPermissions('OWNER',['users.read','users.write']),false);
 assert.equal(hasPermissions('SUPER_ADMIN',['users.read','users.write']),true);
 assert.equal(hasPermissions('UNKNOWN',['erp.read']),false);
});

test('ERP and reporting HTTP endpoints deny anonymous access and untrusted writes',async()=>{
 const old=process.env.DATABASE_URL;delete process.env.DATABASE_URL;let app;
 try{
  app=await createApp();await app.listen(0,'127.0.0.1');const base=await app.getUrl()+'/api/v1';
  for(const path of ['/erp/transactions','/erp/transactions/'+requestId,'/erp/ledgers/accounts/'+accountId,
    '/erp/registers/accounts','/erp/settings','/erp/users','/erp/audit','/erp/reports/summary','/erp/reports/breakdown?group=customer-sales']) {
   assert.equal((await fetch(base+path)).status,401);
  }
  for(const [path,method] of [['/erp/transactions','POST'],['/erp/transactions/'+requestId+'/receive','POST'],
    ['/erp/transactions/'+requestId+'/reverse','POST'],['/erp/registers/accounts','POST'],['/erp/settings','PATCH']]){
   assert.equal((await fetch(base+path,{method,headers:{'Content-Type':'application/json'},body:'{}'})).status,403);
   assert.equal((await fetch(base+path,{method,headers:{Origin:'http://127.0.0.1:5173','X-BP-Request':'1','Content-Type':'application/json'},body:'{}'})).status,401);
  }
 }finally{try{await app?.close();}finally{if(old===undefined)delete process.env.DATABASE_URL;else process.env.DATABASE_URL=old;}}
});
