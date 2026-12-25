import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { parseEnv } from 'node:util';
import { createApp } from '../dist/app.js';
import { createDatabaseClient } from '../dist/database/database.service.js';
import { assertLocalDatabase } from '../dist/auth/bootstrap.js';
import { hashPassword } from '../dist/auth/password.js';
import { completeMfa,installTestKey } from './mfa-helper.mjs';

test('live master records: both roles, create/read/update, duplicate codes, literal search, filters, pagination, concurrent edits and status changes',async()=>{
 const url=parseEnv(readFileSync('.env.auth-test','utf8')).DATABASE_URL;assert.ok(url);assertLocalDatabase(url,'bp_crm_auth_test');
 const db=createDatabaseClient(url),old=process.env.DATABASE_URL,restoreKey=installTestKey();
 const prefix='T-'+randomUUID().slice(0,8).toUpperCase();const password='test-only long passphrase';const users=[];let app;let authorizedFixture=false;
 const modules=[['products','product'],['customers','customer'],['suppliers','supplier']];
 try{
  assert.equal(await db.appUser.count(),0,'Test database must contain no accounts');
  for(const [,model] of modules)assert.equal(await db[model].count(),0,'Test database must contain no master records');
  authorizedFixture=true;
  const passwordHash=await hashPassword(password);
  for(const role of ['SUPER_ADMIN','OWNER'])users.push(await db.appUser.create({data:{email:randomUUID()+'@example.invalid',displayName:'Master test',passwordHash,role},select:{id:true,email:true}}));
  process.env.DATABASE_URL=url;app=await createApp();await app.listen(0,'127.0.0.1');const base=await app.getUrl()+'/api/v1';
  const headers={Origin:'http://127.0.0.1:5173','X-BP-Request':'1','Content-Type':'application/json'};
  async function login(email){const res=await fetch(base+'/auth/login',{method:'POST',headers,body:JSON.stringify({email,password})});const {result}=await completeMfa(base+'/auth',headers,res);return result.headers.get('set-cookie').split(';')[0];}
  const admin=await login(users[0].email),owner=await login(users[1].email);
  const req=(path,method='GET',body,cookie=owner)=>fetch(base+path,{method,headers:{...headers,Cookie:cookie},...(body===undefined?{}:{body:JSON.stringify(body)})});
  for(const [kind,model] of modules){
   const path='/'+kind,extra=kind==='products'?{material:'HDPE',cansPerBundle:12,pieceworkRate:'1.20'}:{contactName:'Test contact',phone:'03000000000',email:'test@example.invalid',city:'Multan',address:'Test address'};
   const first={code:prefix+'-A',name:'Alpha literal_%',...extra},second={code:prefix+'-B',name:'Beta record',...extra};
   const created=await req(path,'POST',first,admin);assert.equal(created.status,201);const row=(await created.json()).data;assert.equal(row.code,first.code);assert.equal(row.revision,1);assert.equal(row.isActive,true);
   const b=await req(path,'POST',second);assert.equal(b.status,201);
   assert.equal((await req(path,'POST',{...first,code:first.code.toLowerCase()})).status,409);
   assert.equal((await req(path,'POST',{...first,code:prefix+'-INVALID',isActive:false})).status,400);
   const found=await req(path+'/'+row.id);assert.equal(found.status,200);assert.equal((await found.json()).data.id,row.id);
   if(kind==='products')assert.equal((await db[model].findUniqueOrThrow({where:{id:row.id}})).pieceworkRate.toFixed(2),'1.20');
   const list=await req(path+'?pageSize=1&page=1&sort=name&direction=asc');assert.equal(list.status,200);const page=await list.json();assert.deepEqual(page.meta,{page:1,pageSize:1,total:2,totalPages:2});assert.equal(page.data[0].id,row.id);
   const literal=await (await req(path+'?search='+encodeURIComponent('_%'))).json();assert.equal(literal.meta.total,1);assert.equal(literal.data[0].id,row.id);
   const updates=await Promise.all([req(path+'/'+row.id,'PATCH',{...first,name:'Alpha updated 1',revision:1}),req(path+'/'+row.id,'PATCH',{...first,name:'Alpha updated 2',revision:1},admin)]);assert.deepEqual(updates.map(r=>r.status).sort(),[200,409]);
   const saved=(await updates.find(r=>r.status===200).json()).data;assert.equal(saved.revision,2);
   assert.equal((await req(path+'/'+row.id+'/status','PATCH',{revision:1,isActive:false})).status,409);
   const deactivated=await req(path+'/'+row.id+'/status','PATCH',{revision:2,isActive:false});assert.equal(deactivated.status,200);assert.equal((await deactivated.json()).data.isActive,false);
   const active=await (await req(path)).json();assert.equal(active.meta.total,1);
   const inactive=await (await req(path+'?status=inactive')).json();assert.equal(inactive.meta.total,1);assert.equal(inactive.data[0].id,row.id);
   const all=await (await req(path+'?status=all')).json();assert.equal(all.meta.total,2);
   const react=await req(path+'/'+row.id+'/status','PATCH',{revision:3,isActive:true});assert.equal(react.status,200);assert.equal((await react.json()).data.revision,4);
   assert.equal(await db[model].count(),2);
   assert.equal((await req(path+'/'+randomUUID())).status,404);assert.equal((await req(path+'/invalid')).status,400);
   assert.equal((await req(path+'/'+row.id,'DELETE',undefined)).status,404);
  }
  // Authorization is read from the database on every request.
  await db.appUser.update({where:{id:users[1].id},data:{isActive:false}});
  assert.equal((await req('/products')).status,401);
 }finally{
  try{await app?.close();}finally{restoreKey();if(old===undefined)delete process.env.DATABASE_URL;else process.env.DATABASE_URL=old;
   try{if(authorizedFixture)for(const [,model] of modules)await db[model].deleteMany({where:{code:{startsWith:prefix+'-'}}});for(const user of users)await db.appUser.deleteMany({where:{id:user.id,email:user.email}});}finally{await db.$disconnect();}
  }
 }
});
