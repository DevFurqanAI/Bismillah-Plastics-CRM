export const masterKinds=['products','customers','suppliers'] as const;
export type MasterKind=typeof masterKinds[number];
export const labels={products:'Products',customers:'Customers',suppliers:'Suppliers'} as const;
export const singular={products:'Product',customers:'Customer',suppliers:'Supplier'} as const;
export type MasterRecord={id:string;code:string;name:string;notes:string;isActive:boolean;revision:number;createdAt:string;updatedAt:string;material?:'HDPE'|'PET';cansPerBundle?:number;pieceworkRate?:string;contactName?:string;phone?:string;email?:string;address?:string;city?:string};
export type ListQuery={search:string;status:'all'|'active'|'inactive';sort:'name'|'code'|'updatedAt';direction:'asc'|'desc';page:number;pageSize:number};
export type MasterList={data:MasterRecord[];meta:{page:number;pageSize:number;total:number;totalPages:number}};
export type Draft={code:string;name:string;notes:string;material:string;cansPerBundle:string;pieceworkRate:string;contactName:string;phone:string;email:string;address:string;city:string};
export function draftFrom(row?:MasterRecord):Draft{return {code:row?.code??'',name:row?.name??'',notes:row?.notes??'',material:row?.material??'HDPE',cansPerBundle:row?.cansPerBundle?.toString()??'',pieceworkRate:row?.pieceworkRate??'',contactName:row?.contactName??'',phone:row?.phone??'',email:row?.email??'',address:row?.address??'',city:row?.city??''};}
export function validateDraft(kind:MasterKind,d:Draft):Record<string,string>{
 const errors:Record<string,string>={};
 if(!/^[A-Z0-9][A-Z0-9_-]{0,39}$/.test(d.code.trim().toUpperCase()))errors.code='Use 1–40 letters, numbers, underscores or hyphens.';
 if(!d.name.trim()||d.name.trim().length>160)errors.name='Enter a name of up to 160 characters.';
 if(d.notes.trim().length>1000)errors.notes='Use at most 1,000 characters.';
 if(kind==='products'){
  if(!['HDPE','PET'].includes(d.material))errors.material='Select HDPE or PET.';
  if(!/^[1-9][0-9]{0,6}$/.test(d.cansPerBundle)||Number(d.cansPerBundle)>1000000)errors.cansPerBundle='Enter a whole number from 1 to 1,000,000.';
  if(!/^(?:0|[1-9][0-9]{0,11})(?:\.[0-9]{1,2})?$/.test(d.pieceworkRate))errors.pieceworkRate='Enter a nonnegative PKR amount, with at most two decimal places.';
 }else{
  for(const [key,max] of [['contactName',120],['phone',40],['email',254],['address',300],['city',100]] as const)if(d[key].trim().length>max)errors[key]=`Use at most ${max} characters.`;
  if(d.email.trim()&&!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(d.email.trim()))errors.email='Enter a valid email address.';
 }
 return errors;
}
export function draftPayload(kind:MasterKind,d:Draft){
 const base={code:d.code.trim().toUpperCase(),name:d.name.trim(),notes:d.notes.trim()};
 return kind==='products'?{...base,material:d.material,cansPerBundle:Number(d.cansPerBundle),pieceworkRate:d.pieceworkRate}:{...base,contactName:d.contactName.trim(),phone:d.phone.trim(),email:d.email.trim(),address:d.address.trim(),city:d.city.trim()};
}
export function queryString(q:ListQuery){return new URLSearchParams({search:q.search,status:q.status,sort:q.sort,direction:q.direction,page:String(q.page),pageSize:String(q.pageSize)}).toString();}
export function formatPkr(value:string){const [whole,fraction='']=value.split('.');return `PKR ${whole.replace(/\B(?=(\d{3})+(?!\d))/g,',')}.${fraction.padEnd(2,'0')}`;}
