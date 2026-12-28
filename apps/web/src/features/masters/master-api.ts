import type { MasterKind,MasterRecord,MasterList,ListQuery } from './master-model.ts';
import { queryString } from './master-model.ts';
export class BusinessError extends Error {
 readonly status:number;readonly fields:Record<string,string>;readonly code:string;
 constructor(status:number,message:string,fields:Record<string,string>={},code=''){super(message);this.status=status;this.fields=fields;this.code=code;}
}
/// Told when the server says this session or its access is no longer valid, so
/// the app can check who is signed in instead of waiting for the next focus.
let accessStale=()=>{};
export const onAccessStale=(listener:()=>void)=>{accessStale=listener;};
const record=(x:unknown):x is Record<string,unknown>=>typeof x==='object'&&x!==null&&!Array.isArray(x);
export async function request(path:string,method='GET',body?:object,signal?:AbortSignal):Promise<unknown>{
 const timeout=new AbortController(),timer=setTimeout(()=>timeout.abort(),15000);
 const abort=()=>timeout.abort();signal?.addEventListener('abort',abort,{once:true});if(signal?.aborted)abort();
 try{
  const res=await fetch('/api/v1'+path,{method,credentials:'same-origin',cache:'no-store',signal:timeout.signal,headers:{Accept:'application/json','X-BP-Features':'settlement,materials',...(method==='GET'?{}:{'Content-Type':'application/json','X-BP-Request':'1'})},...(body?{body:JSON.stringify(body)}:{})});
  const data:unknown=await res.json().catch(()=>null);
  if(!res.ok){
   const error=record(data)&&record(data.error)?data.error:{};
   const fields:Record<string,string>=Object.create(null);
   if(record(error.fieldErrors))for(const [key,value] of Object.entries(error.fieldErrors))if(Array.isArray(value)&&typeof value[0]==='string')fields[key]=value[0];
   const message=res.status===401?'Your session has expired. Sign in again.':res.status===403?'You do not have permission for this action.':res.status===409&&error.code==='STALE_RECORD'?'This record has changed. Reload it before saving again.':res.status===409&&error.code==='CONFLICT'?'This record conflicts with an existing entry.':res.status===409&&typeof error.message==='string'?error.message:res.status===409?'The operation conflicts with current data. Reload and retry.':res.status===404?'Record not found.':res.status===400?'Please correct the entered details.':'The service could not complete the request.';
   if(['UNAUTHORIZED','ACCESS_CHANGED','PASSWORD_CHANGE_REQUIRED'].includes(String(error.code)))accessStale();
   throw new BusinessError(res.status,message,fields,typeof error.code==='string'?error.code:'');
  }
  return data;
 }catch(e){if(e instanceof BusinessError)throw e;throw new BusinessError(0,method==='GET'?'Cannot load records. Check the connection and retry.':'The save could not be confirmed. Check the record before trying again.');}
 finally{clearTimeout(timer);signal?.removeEventListener('abort',abort);}
}
export function parseMaster(kind:MasterKind,x:unknown):MasterRecord{
 const fail=()=>{throw new BusinessError(0,'Unexpected record response.');};
 if(!record(x))return fail();
 for(const key of ['id','name','notes','createdAt','updatedAt'])if(typeof x[key]!=='string')return fail();
 if(typeof x.id!=='string'||!/^[0-9a-f-]{36}$/i.test(x.id)||typeof x.isActive!=='boolean'||typeof x.revision!=='number'||!Number.isSafeInteger(x.revision)||x.revision<1)return fail();
 if(kind==='products'){
  if(typeof x.size !== 'string' || typeof x.sellingPrice !== 'string' ||
     !(x.variant === undefined || x.variant === null || x.variant === 'PURE' || x.variant === 'RECYCLED') ||
     !(typeof x.costPrice === 'string' || x.costPrice === null) ||
     !(typeof x.lowStockThreshold === 'number' || x.lowStockThreshold === null)) return fail();
 }else for(const key of ['contactName','phone','email','address','city'])if(typeof x[key]!=='string')return fail();
 return x as MasterRecord;
}
export async function listMasters(kind:MasterKind,q:ListQuery,signal?:AbortSignal):Promise<MasterList>{
 const x=await request('/'+kind+'?'+queryString(q),'GET',undefined,signal);
 if(!record(x)||!Array.isArray(x.data)||!record(x.meta))throw new BusinessError(0,'Unexpected list response.');
 const {page,pageSize,total,totalPages}=x.meta;
 if(typeof page!=='number'||typeof pageSize!=='number'||typeof total!=='number'||typeof totalPages!=='number'||![page,pageSize,total,totalPages].every(Number.isSafeInteger)||page!==q.page||pageSize!==q.pageSize||total<0||totalPages!==Math.ceil(total/pageSize)||x.data.length>pageSize)throw new BusinessError(0,'Unexpected pagination response.');
 return {data:x.data.map(row=>parseMaster(kind,row)),meta:{page,pageSize,total,totalPages}};
}
async function single(kind:MasterKind,path:string,method='GET',body?:object,signal?:AbortSignal){const x=await request('/'+kind+path,method,body,signal);if(!record(x))throw new BusinessError(0,'Unexpected record response.');return parseMaster(kind,x.data);}
export const getMaster=(kind:MasterKind,id:string,signal?:AbortSignal)=>single(kind,'/'+encodeURIComponent(id),'GET',undefined,signal);
export const updateMaster=(kind:MasterKind,id:string,body:object)=>single(kind,'/'+encodeURIComponent(id),'PATCH',body);
export const setMasterStatus=(kind:MasterKind,id:string,revision:number,isActive:boolean)=>single(kind,'/'+encodeURIComponent(id)+'/status','PATCH',{revision,isActive});
