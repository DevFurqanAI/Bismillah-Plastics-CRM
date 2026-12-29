import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { parseEnv } from 'node:util';
import { createApp } from '../dist/app.js';
import { createDatabaseClient } from '../dist/database/database.service.js';
import { assertLocalDatabase } from '../dist/auth/bootstrap.js';
import { totpAt } from '../dist/auth/mfa-crypto.js';
import { hashPassword, verifyPassword } from '../dist/auth/password.js';
import { businessDateAt } from '../dist/common/utils/business-date.js';
import { completeMfa, installTestKey } from './mfa-helper.mjs';

test('ERP posting integrates drafts, exact totals, stock, ledgers, accounts, reports and role-restricted administration', async () => {
  const url = parseEnv(readFileSync('.env.auth-test','utf8')).DATABASE_URL;
  assertLocalDatabase(url,'bp_crm_auth_test');
  const db = createDatabaseClient(url);
  const oldUrl = process.env.DATABASE_URL;
  const restoreKey = installTestKey();
  const date = businessDateAt(new Date());
  const actorIds = [];
  const tag = randomUUID().slice(0,8);
  const names = str => 'ERP fixture '+tag+' '+str;
  const tracked = {};
  let app;
  try {
    assert.equal(await db.appUser.count(), 0, 'Dedicated authentication test DB must be empty');
    const password = randomUUID();
    const passwordHash = await hashPassword(password);
    const owner = await db.appUser.create({data:{email:tag+'-owner@example.invalid',displayName:names('Owner'),role:'OWNER',passwordHash}});
    const admin = await db.appUser.create({data:{email:tag+'-admin@example.invalid',displayName:names('Admin'),role:'SUPER_ADMIN',passwordHash}});
    actorIds.push(owner.id, admin.id);

    process.env.DATABASE_URL = url;
    app = await createApp();
    await app.listen(0,'127.0.0.1');
    const base = await app.getUrl()+'/api/v1';
    const headers = {Origin:'http://127.0.0.1:5173','X-BP-Request':'1','X-BP-Features':'settlement,materials','Content-Type':'application/json'};
    async function login(user) {
      const login = await fetch(base+'/auth/login',{method:'POST',headers,body:JSON.stringify({email:user.email,password})});
      const {result,key,step} = await completeMfa(base+'/auth',headers,login);
      assert.equal(result.status,200);
      return {cookie:result.headers.get('set-cookie').split(';')[0],key,step};
    }
    const {cookie:ownerCookie}=await login(owner);
    const {cookie:adminCookie,key:adminKey,step:adminStep}=await login(admin);
    async function call(path, {method='GET',input,cookie=ownerCookie,status=method==='POST'?201:200}={}) {
      const r=await fetch(base+path,{method,headers:{...headers,...(cookie?{Cookie:cookie}:{})},...(input?{body:JSON.stringify(input)}:{})});
      const data=await r.json();
      assert.equal(r.status,status,JSON.stringify(data));
      return data;
    }
    const post=(path,input,status=201)=>call(path,{method:'POST',input,status}).then(result=>result.data);
    const entry=(kind,input)=>({kind,date,requestId:randomUUID(),...input});
    const transactions='/erp/transactions';
    const action=()=>({date,requestId:randomUUID(),notes:'Test reversal'});
    const account=key=>'/erp/ledgers/accounts/'+key;
    const makeAccount=(kind,label,openingBalance)=>post('/erp/registers/accounts',{name:names(label),kind,openingDate:date,openingBalance,requestId:randomUUID()});
    const cash=tracked.cash=await makeAccount('CASH','Cash','100.00');
    const bank=tracked.bank=await makeAccount('BANK','Bank','0');
    const renamedCash=await call('/erp/registers/accounts/'+cash.id,{method:'PATCH',
      input:{name:cash.name+' renamed',details:'',isActive:true,revision:cash.revision}});
    assert.equal(renamedCash.data.revision,cash.revision+1);
    await call('/erp/registers/accounts/'+cash.id,{method:'PATCH',
      input:{name:cash.name,details:'',isActive:true,revision:cash.revision},status:409});
    const accountList=await call('/erp/registers/accounts?search='+encodeURIComponent(tag));
    assert.equal(accountList.data.find(row=>row.id===cash.id).balance,'100.00');
    const accountGet=await call('/erp/registers/accounts/'+cash.id);
    assert.equal(accountGet.data.name,renamedCash.data.name);
    const customer=tracked.customer=await post('/customers',{name:names('Customer')});
    const supplier=tracked.supplier=await post('/suppliers',{name:names('Supplier')});
    const product=tracked.product=await post('/products',{name:names('Product'),variant:'PURE',sellingPrice:'12.01',costPrice:'3.20',lowStockThreshold:5});
    const employee=tracked.employee=await post('/erp/registers/employees',{name:names('Worker'),joiningDate:date});
    const category=tracked.category=await post('/erp/registers/expense-categories',{name:names('Electricity')});
    const stock=async()=> (await db.finishedStock.findUnique({where:{productId:product.id}}))?.quantity??0;
    const customerLedger='/erp/ledgers/customers/'+customer.id;
    const supplierLedger='/erp/ledgers/suppliers/'+supplier.id;
    const balance=async(path,expected)=>assert.equal(Number((await call(path)).balance),expected);
    await call('/erp/reports/summary',{cookie:null,status:401});
    await call('/erp/users',{status:403});
    const users=await call('/erp/users',{cookie:adminCookie});
    assert.equal(users.data.length,2);
    assert.equal('passwordHash' in users.data[0],false);
    assert.equal('mfaSecret' in users.data[0],false);

    const dana=await post('/materials',{requestId:randomUUID(),name:names('Dana'),classification:'PURE_DANA',unit:'KG'});
    const danaStock=async()=>Number((await call('/materials/'+dana.id)).data.quantity);
    await post('/finished-stock/opening',{requestId:randomUUID(),productId:product.id,quantity:10,date});
    await post('/materials/opening',{requestId:randomUUID(),materialId:dana.id,quantity:'1.5',date});
    const purchase=await post(transactions,entry('PURCHASE',{draft:true,supplierId:supplier.id,
      lines:[{materialId:dana.id,quantity:'10',rate:'5.21'}],discount:'2.10',charges:'1.00'}));
    assert.equal(purchase.state,'DRAFT');
    assert.equal(purchase.amount,'51');
    await balance(supplierLedger,0);
    assert.deepEqual([await stock(),await danaStock()],[10,1.5]);
    const receive={requestId:randomUUID(),paid:'11',accountId:cash.id};
    const first=await post(transactions+'/'+purchase.id+'/receive',receive);
    assert.equal(first.state,'POSTED');
    assert.equal((await post(transactions+'/'+purchase.id+'/receive',receive)).id,first.id);
    assert.equal(first.payments.length,1);
    assert.deepEqual([await stock(),await danaStock()],[10,11.5],'bought dana is not finished stock');
    await balance(supplierLedger,40);
    await balance(account(cash.id),89);
    const supplierBalances=await call('/erp/reports/breakdown?group=supplier-balances&search='+tag);
    assert.equal(Number(supplierBalances.data.find(row=>row.id===supplier.id).amount),40);
    const supplierPurchases=await call('/erp/reports/breakdown?group=supplier-purchases&from='+date+'&to='+date+'&search='+tag);
    assert.equal(Number(supplierPurchases.data.find(row=>row.id===supplier.id).amount),51);

    const sales='/sales/invoices';
    const invoice=await post(sales,{requestId:randomUUID(),date,customerId:customer.id,draft:true,
      lines:[{productId:product.id,quantity:4,rate:'12.01'}],discount:'2.04',charges:'3.00'});
    assert.equal(invoice.state,'DRAFT');
    assert.equal(invoice.total,'49');
    await balance(customerLedger,0);
    assert.equal(await stock(),10);
    const issued=await post(sales+'/'+invoice.id+'/issue',{requestId:randomUUID(),paid:'9',accountId:cash.id});
    assert.equal(issued.lines[0].unitCost,'3.2');
    assert.equal(await stock(),6);
    await balance(account(cash.id),98);
    await balance(customerLedger,40);
    await post(transactions,entry('CUSTOMER_OPENING',{customerId:customer.id,amount:'5'}));
    await post(transactions,entry('CUSTOMER_PAYMENT',{customerId:customer.id,amount:'50',accountId:bank.id}));
    await balance(customerLedger,-5);
    const customerBalances=await call('/erp/reports/breakdown?group=customer-balances&search='+tag);
    assert.equal(Number(customerBalances.data.find(row=>row.id===customer.id).amount),-5);
    const customerSales=await call('/erp/reports/breakdown?group=customer-sales&from='+date+'&to='+date+'&search='+tag);
    assert.equal(Number(customerSales.data.find(row=>row.id===customer.id).amount),49);
    const productSales=await call('/erp/reports/breakdown?group=product-sales&from='+date+'&to='+date+'&search='+tag);
    assert.equal(Number(productSales.data.find(row=>row.id===product.id).amount),48.04);

    const expense=await post(transactions,entry('EXPENSE',{amount:'2.25',accountId:cash.id,categoryId:category.id,notes:'Meter'}));
    await post(transactions,entry('TRANSFER',{amount:'12',accountId:cash.id,destinationId:bank.id}));
    const filtered = await call(transactions+'?kind=EXPENSE&minAmount=2.25&maxAmount=3&sort=amount&direction=asc');
    assert.deepEqual(filtered.data.map(row=>row.id),[expense.id]);
    assert.equal((await call(transactions+'?kind=EXPENSE&minAmount=3')).meta.total,0);
    await balance(account(cash.id),83.75);
    await balance(account(bank.id),62);
    await post(transactions,entry('WITHDRAWAL',{amount:'84',accountId:cash.id}),409);
    await balance(account(cash.id),83.75);
    await post(transactions,entry('DAMAGE',{quantity:7,productId:product.id,notes:'Damage'}),409);
    await post(transactions,entry('PRODUCTION',{quantity:2,productId:product.id,employeeId:employee.id,materials:[{materialId:dana.id,quantity:'1.5'}]}));
    assert.deepEqual([await stock(),await danaStock()],[8,10]);

    const overview=(await call('/erp/reports/summary?from='+date+'&to='+date)).data;
    assert.deepEqual(overview.financial,{sales:'49.00',returns:'0',discounts:'2.04',purchases:'51.00',expenses:'2.25',billedExpenses:'0',cogs:'12.80',gross:'36.20',net:'33.95',inventoryLoss:'0',inventoryLossKnown:'0',uncostedLosses:0});
    assert.deepEqual(overview.series,{step:'day',points:[{date,sales:'49.00',purchases:'51.00',expenses:'2.25',production:'2',cogs:'12.80',inventoryLoss:'0',net:'33.95'}]});
    const grouped=await call('/erp/reports/breakdown?group=product-production');
    assert.equal(grouped.data[0].amount,'2');
    const employeeProduction=await call('/erp/reports/breakdown?group=employee-production&search='+tag);
    assert.equal(Number(employeeProduction.data.find(row=>row.id===employee.id).amount),2);

    const employeeJoiningDate=employee.joiningDate.slice(0,10);
    const updatedEmployee=await call('/erp/registers/employees/'+employee.id,{method:'PATCH',
      input:{name:employee.name,phone:'',address:'',joiningDate:employeeJoiningDate,designation:'',employmentType:'',notes:'Updated',isActive:true,revision:employee.revision}});
    assert.equal(updatedEmployee.data.revision,employee.revision+1);
    await call('/erp/registers/employees/'+employee.id,{method:'PATCH',
      input:{name:employee.name,phone:'',address:'',joiningDate:employeeJoiningDate,designation:'',employmentType:'',notes:'Stale',isActive:true,revision:employee.revision},status:409});
    const updatedCategory=await call('/erp/registers/expense-categories/'+category.id,{method:'PATCH',
      input:{name:category.name,isActive:true,revision:category.revision}});
    assert.equal(updatedCategory.data.revision,category.revision+1);
    await call('/erp/registers/expense-categories/'+category.id,{method:'PATCH',
      input:{name:category.name,isActive:true,revision:category.revision},status:409});

    await post(transactions+'/'+purchase.id+'/reverse',action(),409);
    await post(sales+'/'+invoice.id+'/cancel',action(),409);
    await post('/sales/receipts/'+issued.receipts[0].id+'/reverse',action());
    await post(sales+'/'+invoice.id+'/cancel',action());
    assert.equal(await stock(),12);
    const afterCancel=(await call('/erp/reports/summary?from='+date+'&to='+date)).data.financial;
    assert.equal(Number(afterCancel.sales),0);
    assert.equal(Number(afterCancel.returns),49);
    assert.equal(Number(afterCancel.discounts),0);
    assert.equal(Number(afterCancel.cogs),0);
    await post(transactions+'/'+expense.id+'/reverse',action());
    await post(transactions+'/'+first.payments[0].id+'/reverse',action());
    await post(transactions+'/'+purchase.id+'/reverse',action());
    assert.deepEqual([await stock(),await danaStock()],[12,0]);
    await balance(supplierLedger,0);
    await balance(customerLedger,-45);
    await balance(account(cash.id),88);
    await balance(account(bank.id),62);

    // --- administrative account recovery -------------------------------
    const temporary = randomUUID() + 'Aa1';
    // Refused on your own account: self-service goes through Account
    // security, which also demands a current authenticator code.
    await call('/erp/users/'+admin.id+'/password',{method:'POST',cookie:adminCookie,input:{password:temporary},status:409});
    await call('/erp/users/'+admin.id+'/authenticator/reset',{method:'POST',cookie:adminCookie,status:409});
    // Policy still applies to a reset, not only to creation.
    await call('/erp/users/'+owner.id+'/password',{method:'POST',cookie:adminCookie,input:{password:'short'},status:400});
    // An OWNER must not be able to reset anyone, including themselves.
    await call('/erp/users/'+admin.id+'/password',{method:'POST',cookie:ownerCookie,input:{password:temporary},status:403});

    const beforeReset = (await db.appUser.findUnique({where:{id:owner.id}})).passwordHash;
    await call('/erp/users/'+owner.id+'/password',{method:'POST',cookie:adminCookie,input:{password:temporary},status:200});
    const afterReset = await db.appUser.findUnique({where:{id:owner.id}});
    assert.notEqual(afterReset.passwordHash, beforeReset, 'the stored hash must change');
    assert.notEqual(afterReset.passwordHash, temporary, 'the password must never be stored in the clear');
    assert.ok(await verifyPassword(afterReset.passwordHash, temporary), 'the new password must work');
    assert.equal(await db.authSession.count({where:{userId:owner.id}}), 0, 'a reset must revoke that user’s sessions');

    // Clearing the authenticator discards the recovery codes issued against
    // the secret being replaced, otherwise they would still grant entry.
    await db.recoveryCode.create({data:{userId:owner.id, codeHash:'0'.repeat(64)}});
    await call('/erp/users/'+owner.id+'/authenticator/reset',{method:'POST',cookie:adminCookie,status:200});
    const cleared = await db.appUser.findUnique({where:{id:owner.id}});
    assert.equal(cleared.mfaSecret, null, 'the authenticator secret must be cleared');
    assert.equal(await db.recoveryCode.count({where:{userId:owner.id}}), 0, 'old recovery codes must not survive');

    await call('/erp/users/'+owner.id,{method:'PATCH',cookie:adminCookie,input:{role:'OWNER',isActive:false}});
    await call('/erp/registers/accounts',{status:401});
    // A subject that is not a uuid must not take the page down. subjectId is
    // VarChar(40) but every table it points at keys on uuid, and Postgres
    // raises invalid input syntax rather than returning nothing, so an
    // unmatched value has to be filtered out before the lookup.
    await db.businessAudit.create({data:{actorId:admin.id, subjectId:'not-a-uuid', action:'USER_CREATE'}});
    await db.businessAudit.create({data:{actorId:admin.id, subjectId:'1', action:'BUSINESS_SETTINGS_UPDATE'}});

    const history=await call('/erp/audit',{cookie:adminCookie});
    const malformed=history.data.find(row=>row.subjectId==='not-a-uuid');
    assert.ok(malformed, 'the page must still render');
    assert.equal(malformed.subjectName, null, 'an unresolvable subject is null, not an error');
    assert.equal(history.data.find(row=>row.action==='BUSINESS_SETTINGS_UPDATE').subjectName,'Business settings');
    for (const action of ['USER_PASSWORD_RESET','USER_MFA_RESET']) {
      const entry = history.data.find(row=>row.action===action);
      assert.ok(entry, action+' must be audited');
      assert.equal(entry.subjectName, owner.displayName, action+' must name its subject');
    }
    const access=history.data.find(row=>row.action==='USER_ACCESS_UPDATE');
    assert.ok(access);
    // The log has to name people and records, not identifiers. subjectId is a
    // bare string shared by five kinds of record, so resolution is driven by
    // the action: a mapping that silently loses an action would show
    // "No longer exists" against a record that is perfectly present.
    assert.equal(access.subjectName, owner.displayName, 'USER_ACCESS_UPDATE subject should resolve to the user');
    assert.ok(access.actorName, 'the acting administrator should be named');
    assert.notEqual(access.actorName, access.actorId);
    const employeeEntry=history.data.find(row=>row.action==='EMPLOYEE_CREATE');
    if(employeeEntry) assert.ok(employeeEntry.subjectName, 'EMPLOYEE_CREATE subject should resolve to the employee');
    const settingsEntry=history.data.find(row=>row.action==='BUSINESS_SETTINGS_UPDATE');
    if(settingsEntry) assert.equal(settingsEntry.subjectName,'Business settings');
    // Every action the server writes must be in the mapping.
    for(const row of history.data) {
      assert.ok(row.subjectName!==undefined,'subjectName must always be present, even when null');
      assert.ok(row.actorName!==undefined,'actorName must always be present, even when null');
    }
    const nextPassword = randomUUID();
    const rotate = (code,accountPassword=password) => fetch(base+'/auth/password/change',{
      method:'POST',headers:{...headers,Cookie:adminCookie},body:JSON.stringify({password:accountPassword,nextPassword,code}),
    });
    assert.equal((await rotate(totpAt(adminKey,adminStep))).status,401);
    assert.equal((await rotate(totpAt(adminKey,adminStep+1n),randomUUID())).status,401);
    assert.equal((await rotate(totpAt(adminKey,adminStep+1n))).status,204);
    await call('/erp/users',{cookie:adminCookie,status:401});
    const passwordLogin = next => fetch(base+'/auth/login',{method:'POST',headers,
      body:JSON.stringify({email:admin.email,password:next})});
    assert.equal((await passwordLogin(password)).status,401);
    assert.equal((await passwordLogin(nextPassword)).status,200);
  } finally {
    await app?.close();
    if(oldUrl===undefined)delete process.env.DATABASE_URL;else process.env.DATABASE_URL=oldUrl;
    restoreKey();
    const actors={actorId:{in:actorIds}};
    try{
      const invoices=await db.saleInvoice.findMany({where:actors,select:{id:true}});
      const bills=await db.businessTransaction.findMany({where:actors,select:{id:true,reversesId:true,billId:true}});
      const ids=invoices.map(row=>row.id);
      const billIds=bills.map(row=>row.id);
      await db.stockMovement.deleteMany({where:actors});
      await db.saleReceipt.deleteMany({where:{invoiceId:{in:ids}}});
      await db.saleLine.deleteMany({where:{invoiceId:{in:ids}}});
      await db.saleInvoice.deleteMany({where:{id:{in:ids}}});
      await db.businessLine.deleteMany({where:{transactionId:{in:billIds}}});
      await db.supplyLine.deleteMany({where:{transactionId:{in:billIds}}});
      const materials=(await db.materialMovement.findMany({where:actors,select:{materialId:true}})).map(row=>row.materialId);
      await db.materialMovement.deleteMany({where:actors});
      await db.material.deleteMany({where:{id:{in:materials}}});
      for(const rows of [bills.filter(row=>row.reversesId),bills.filter(row=>!row.reversesId&&row.billId),bills]){
        await db.businessTransaction.deleteMany({where:{id:{in:rows.map(row=>row.id)}}});
      }
      await db.erpRequest.deleteMany({where:actors});
      await db.businessAudit.deleteMany({where:actors});
      if(tracked.product){
        await db.finishedStock.deleteMany({where:{productId:tracked.product.id}});
        await db.product.delete({where:{id:tracked.product.id}});
      }
      for(const [model,key] of [['customer','customer'],['supplier','supplier'],['employee','employee'],['expenseCategory','category'],['paymentAccount','bank'],['paymentAccount','cash']]){
        if(tracked[key])await db[model].delete({where:{id:tracked[key].id}});
      }
      await db.appUser.deleteMany({where:{id:{in:actorIds}}});
    }finally{await db.$disconnect();}
  }
});
