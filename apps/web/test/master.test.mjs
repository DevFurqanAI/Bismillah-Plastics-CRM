import test from 'node:test';
import assert from 'node:assert/strict';
import { productLabel,draftFrom,draftPayload,validateDraft,queryString,formatPkr } from '../src/features/masters/master-model.ts';
import { navigation,pageLabel } from '../src/app/navigation.ts';
test('product form validates stock thresholds and exact prices without rounding',()=>{
 const d={...draftFrom(),name:' 10 L ',size:'10 L',lowStockThreshold:'12',sellingPrice:'1.20'};
 assert.deepEqual(validateDraft('products',d),{});
 assert.deepEqual(draftPayload('products',d),{name:'10 L',notes:'',size:'10 L',variant:null,lowStockThreshold:12,sellingPrice:'1.20',costPrice:null});
 for(const value of ['-1','1.5','1e3','2147483648'])assert.ok(validateDraft('products',{...d,lowStockThreshold:value}).lowStockThreshold);
 for(const value of ['-1','1.001','1e2',''])assert.ok(validateDraft('products',{...d,sellingPrice:value}).sellingPrice);
 assert.equal(formatPkr('999999999999.9'),'PKR 999,999,999,999.90');
});
test('customer and supplier forms use names and keep phone numbers as strings',()=>{
 const d={...draftFrom(),name:' Party ',phone:'03001234567',email:'person@example.invalid'};
 for(const kind of ['customers','suppliers']){assert.deepEqual(validateDraft(kind,d),{});const payload=draftPayload(kind,d);assert.equal('code' in payload,false);assert.equal(payload.phone,'03001234567');assert.equal('material' in payload,false);assert.ok(validateDraft(kind,{...d,email:'bad'}).email);}
});
test('search parameters encode literal special characters and retain server paging',()=>{
 const q={search:'A & B_%',status:'all',sort:'updatedAt',direction:'desc',page:2,pageSize:50};
 assert.deepEqual(Object.fromEntries(new URLSearchParams(queryString(q))),{...q,page:'2',pageSize:'50'});
});
test('master navigation is permission-aware and nested record routes retain section labels',()=>{
 const access={role:'OWNER',permissions:['products.read','suppliers.write']};
 assert.equal(navigation(access).some(x=>x.path==='/products'),true);
 assert.equal(navigation(access).some(x=>x.path==='/suppliers'),false);
 assert.equal(navigation(access).some(x=>x.path==='/customers'),false);
 assert.equal(pageLabel('/products/123/edit',access),'Products');
 assert.equal(pageLabel('/products-other',access),'Page');
 assert.equal(navigation({role:'UNKNOWN',permissions:['products.read']}).some(x=>x.path==='/products'),false);
});

test('business API sends cookie credentials and CSRF on writes, validates responses and never retries uncertain saves',async()=>{
 const {listMasters,updateMaster,setMasterStatus,BusinessError}=await import('../src/features/masters/master-api.ts');
 const {createMaster}=await import('../src/features/masters/create-master.ts');
 const oldFetch=globalThis.fetch;const calls=[];
 const row={id:'00000000-0000-4000-8000-000000000001',name:'Can',notes:'',size:'10 L',lowStockThreshold:12,sellingPrice:'1.2',costPrice:null,revision:1,isActive:true,createdAt:'2026-12-26T00:00:00Z',updatedAt:'2026-12-26T00:00:00Z'};
 try{
  globalThis.fetch=async(url,init)=>{calls.push({url,init});return Response.json(init.method==='GET'?{data:[row],meta:{page:1,pageSize:20,total:1,totalPages:1}}:{data:row});};
  const result=await listMasters('products',{search:'A_%',status:'active',sort:'name',direction:'asc',page:1,pageSize:20});assert.equal(result.data[0].id,row.id);
  await createMaster('products',{code:'P1',requestId:'k'});await updateMaster('products',row.id,{revision:1});await setMasterStatus('products',row.id,1,false);
  assert.equal(calls[0].init.credentials,'same-origin');assert.equal(calls[0].init.cache,'no-store');assert.equal(new URLSearchParams(calls[0].url.split('?')[1]).get('search'),'A_%');
  for(const call of calls.slice(1))assert.equal(call.init.headers['X-BP-Request'],'1');
  assert.equal(calls[2].init.method,'PATCH');assert.deepEqual(JSON.parse(calls[3].init.body),{revision:1,isActive:false});
  globalThis.fetch=async()=>Response.json({error:{code:'STALE_RECORD'}},{status:409});
  await assert.rejects(updateMaster('products',row.id,{revision:1}),e=>e instanceof BusinessError&&e.status===409&&e.code==='STALE_RECORD');
  globalThis.fetch=async()=>Response.json({error:{code:'VALIDATION_ERROR',fieldErrors:{code:['Invalid value.']}}},{status:400});
  await assert.rejects(createMaster('products',{requestId:'k'}),e=>e.status===400&&e.fields.code==='Invalid value.');
  let attempts=0;globalThis.fetch=async()=>{attempts++;throw new Error('offline');};
  await assert.rejects(createMaster('products',{requestId:'k'}),e=>e.status===0&&e.message.includes('could not be confirmed'));assert.equal(attempts,1);
  globalThis.fetch=async()=>Response.json({data:{...row,sellingPrice:1.2}});
  await assert.rejects(createMaster('products',{requestId:'k'}),e=>e.status===0);
 }finally{globalThis.fetch=oldFetch;}
});
test('a chosen product says which dana it is made from, once',()=>{
 assert.equal(productLabel({name:'Can',variant:'PURE'}),'Can (Pure)');
 assert.equal(productLabel({name:'Recycled can',variant:'RECYCLED'}),'Recycled can');
 assert.equal(productLabel({name:'Can',variant:null}),'Can');
});
test('a product keeps its variant, and lists can be narrowed by it',()=>{
 assert.equal(draftPayload('products',{...draftFrom(),name:'Can',variant:'RECYCLED'}).variant,'RECYCLED');
 assert.equal(draftFrom({variant:'PURE'}).variant,'PURE');
 const q={search:'',status:'active',sort:'name',direction:'asc',page:1,pageSize:20};
 assert.equal(new URLSearchParams(queryString(q)).has('variant'),false);
 assert.equal(new URLSearchParams(queryString({...q,variant:'PURE'})).get('variant'),'PURE');
});
