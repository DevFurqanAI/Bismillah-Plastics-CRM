export const masterKinds=['products','customers','suppliers'] as const;
export type MasterKind=typeof masterKinds[number];
export const labels={products:'Products',customers:'Customers',suppliers:'Suppliers'} as const;
export const singular={products:'Product',customers:'Customer',suppliers:'Supplier'} as const;
/// Cans of pure and of recycled dana are separate products.
export type Variant='PURE'|'RECYCLED';
export const variantLabels={PURE:'Pure dana',RECYCLED:'Recycled dana'} as const;
export const variantText=(variant?:Variant|null)=>variant?variantLabels[variant]:'Not set';
/// The name the server puts on documents, so a pure and a recycled can of one
/// name are never confused once chosen.
export function productLabel(row:{name:string;variant?:Variant|null}){
 const word=row.variant==='PURE'?'Pure':row.variant==='RECYCLED'?'Recycled':'';
 return !word||new RegExp('\\b'+word+'\\b','i').test(row.name)?row.name:`${row.name} (${word})`;
}
export type MasterRecord={variant?:Variant|null;id:string;name:string;notes:string;isActive:boolean;revision:number;createdAt:string;updatedAt:string;size?:string;sellingPrice?:string;costPrice?:string|null;lowStockThreshold?:number|null;stock?:{quantity:number}|null;contactName?:string;phone?:string;email?:string;address?:string;city?:string};
export type ListQuery={search:string;status:'all'|'active'|'inactive';sort:'name'|'updatedAt';direction:'asc'|'desc';page:number;pageSize:number;variant?:string};
export type MasterList={data:MasterRecord[];meta:{page:number;pageSize:number;total:number;totalPages:number}};
export type Draft={variant:''|Variant;name:string;notes:string;size:string;sellingPrice:string;costPrice:string;lowStockThreshold:string;contactName:string;phone:string;email:string;address:string;city:string};
export function draftFrom(row?:MasterRecord):Draft{return {variant:row?.variant??'',name:row?.name??'',notes:row?.notes??'',size:row?.size??'',sellingPrice:row?.sellingPrice??'0',costPrice:row?.costPrice??'',lowStockThreshold:row?.lowStockThreshold?.toString()??'',contactName:row?.contactName??'',phone:row?.phone??'',email:row?.email??'',address:row?.address??'',city:row?.city??''};}
export function validateDraft(kind:MasterKind,d:Draft):Record<string,string>{
 const errors:Record<string,string>={};
 if(!d.name.trim()||d.name.trim().length>160)errors.name='Enter a name of up to 160 characters.';
 if(d.notes.trim().length>1000)errors.notes='Use at most 1,000 characters.';
 if(kind==='products'){
  const money = /^(?:0|[1-9][0-9]{0,11})(?:\.[0-9]{1,2})?$/;
  if (!money.test(d.sellingPrice)) errors.sellingPrice = 'Enter a nonnegative PKR amount with at most two decimal places.';
  if (d.costPrice && !money.test(d.costPrice)) errors.costPrice = errors.sellingPrice ?? 'Enter a valid PKR amount.';
  if (d.lowStockThreshold && (!/^\d+$/.test(d.lowStockThreshold) || Number(d.lowStockThreshold) > 2147483647)) {
    errors.lowStockThreshold = 'Enter a whole nonnegative quantity.';
  }
 }else{
  for(const [key,max] of [['contactName',120],['phone',40],['email',254],['address',300],['city',100]] as const)if(d[key].trim().length>max)errors[key]=`Use at most ${max} characters.`;
  if(d.email.trim()&&!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(d.email.trim()))errors.email='Enter a valid email address.';
 }
 return errors;
}
export function draftPayload(kind:MasterKind,d:Draft){
 const base={name:d.name.trim(),notes:d.notes.trim()};
 return kind==='products'?{...base,size:d.size.trim(),variant:d.variant||null,sellingPrice:d.sellingPrice,costPrice:d.costPrice||null,lowStockThreshold:d.lowStockThreshold ? Number(d.lowStockThreshold) : null}:{...base,contactName:d.contactName.trim(),phone:d.phone.trim(),email:d.email.trim(),address:d.address.trim(),city:d.city.trim()};
}
export function queryString(q:ListQuery){return new URLSearchParams({search:q.search,status:q.status,sort:q.sort,direction:q.direction,page:String(q.page),pageSize:String(q.pageSize),...(q.variant?{variant:q.variant}:{})}).toString();}
/// Exact decimal text in, grouped text out. Anything else is not a figure, and
/// must never read as one. Checked with the mobile app by fixtures/money.json.
export function formatPkr(value:string){
 if(!/^-?\d+(?:\.\d{1,2})?$/.test(value))return 'Unavailable';
 const [whole,fraction='']=value.split('.');
 return `PKR ${whole.replace(/\B(?=(\d{3})+(?!\d))/g,',')}.${fraction.padEnd(2,'0')}`;
}
