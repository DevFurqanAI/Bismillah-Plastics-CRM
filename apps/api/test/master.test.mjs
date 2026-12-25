import test from 'node:test';
import assert from 'node:assert/strict';
import { productSchema,partySchema,productUpdateSchema,statusSchema,listSchema,literalSearch } from '../dist/masters/master.schemas.js';
import { permissionsFor,hasPermissions } from '../dist/auth/access-policy.js';
import { createApp } from '../dist/app.js';
const good={code:' hd-01 ',name:' 10 L Can ',material:'HDPE',cansPerBundle:12,pieceworkRate:'1.2'};
test('product validation canonicalizes codes, preserves exact money and rejects unsafe values',()=>{
 assert.deepEqual(productSchema.parse(good),{code:'HD-01',name:'10 L Can',material:'HDPE',cansPerBundle:12,pieceworkRate:'1.20',notes:''});
 for(const bad of [{code:'a b'},{name:' '},{material:'UNKNOWN'},{cansPerBundle:0},{cansPerBundle:1.5},{cansPerBundle:'12'},{pieceworkRate:1.2},{pieceworkRate:'-1'},{pieceworkRate:'1.001'},{pieceworkRate:'1000000000000'},{isActive:false},{revision:1}])assert.equal(productSchema.safeParse({...good,...bad}).success,false,JSON.stringify(bad));
 assert.equal(productUpdateSchema.safeParse({...good,revision:1}).success,true);
 assert.equal(productUpdateSchema.safeParse(good).success,false);
 assert.equal(statusSchema.safeParse({revision:0,isActive:false}).success,false);
});
test('party records, pagination and search accept only explicitly supported values',()=>{
 assert.deepEqual(partySchema.parse({code:'c-1',name:'Party'}),{code:'C-1',name:'Party',notes:'',contactName:'',phone:'',email:'',address:'',city:''});
 assert.equal(partySchema.safeParse({code:'c-1',name:'Party',email:'invalid'}).success,false);
 assert.equal(partySchema.safeParse({code:'c-1',name:'Party',balance:100}).success,false);
 assert.deepEqual(listSchema.parse({}),{page:1,pageSize:20,search:'',status:'active',sort:'name',direction:'asc'});
 for(const bad of [{page:'0'},{pageSize:'101'},{sort:'passwordHash'},{direction:'random'},{status:'deleted'},{unknown:'yes'}])assert.equal(listSchema.safeParse(bad).success,false);
 assert.equal(literalSearch('a_%\\b'),'a\\_\\%\\\\b');
});
test('both factory roles receive only explicit master data permissions',()=>{
 for(const role of ['OWNER','SUPER_ADMIN'])for(const kind of ['products','customers','suppliers'])assert.equal(hasPermissions(role,[kind+'.read',kind+'.write']),true);
 assert.equal(hasPermissions('OWNER',['users.read']),false);
 assert.equal(hasPermissions('SUPER_ADMIN',['products.delete']),false);
 assert.deepEqual(permissionsFor('UNKNOWN'),[]);
});
test('real HTTP denies anonymous master access, untrusted writes, and documents all master routes',async()=>{
 const old=process.env.DATABASE_URL;delete process.env.DATABASE_URL;let app;
 try{
  app=await createApp();await app.listen(0,'127.0.0.1');const base=await app.getUrl()+'/api/v1';const id='00000000-0000-4000-8000-000000000001';
  const headers={Origin:'http://127.0.0.1:5173','X-BP-Request':'1','Content-Type':'application/json'};
  const doc=await (await fetch(base+'/docs-json')).json();
  for(const kind of ['products','customers','suppliers']){
   const root='/'+kind;
   for(const path of [root,root+'/'+id])assert.equal((await fetch(base+path)).status,401);
   for(const [method,path] of [['POST',root],['PATCH',root+'/'+id],['PATCH',root+'/'+id+'/status']]){
    assert.equal((await fetch(base+path,{method,headers:{'Content-Type':'application/json'},body:'{}'})).status,403);
    assert.equal((await fetch(base+path,{method,headers,body:'{}'})).status,401);
   }
   for(const [method,path] of [['get',root],['post',root],['get',root+'/{id}'],['patch',root+'/{id}'],['patch',root+'/{id}/status']])assert.deepEqual(doc.paths['/api/v1'+path][method].security,[{session:[]}]);
  }
 }finally{try{await app?.close();}finally{if(old===undefined)delete process.env.DATABASE_URL;else process.env.DATABASE_URL=old;}}
});
