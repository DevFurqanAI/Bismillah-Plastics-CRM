import { request,BusinessError } from '../masters/master-api.ts';
export type Page<T>={data:T[];meta:{page:number;pageSize:number;total:number;totalPages:number}};
export type Price={customerId:string;productId:string;rate:string;revision:number;product:{id:string;name:string;code:string;isActive:boolean}};
export type Stock={id:string;code:string;name:string;isActive:boolean;cansPerBundle:number;stock:null|{bundles:number;cansPerBundle:number}};
export type Movement={id:string;productId:string;date:string;kind:string;bundles:number;cansPerBundle:number;notes:string;invoiceId:string|null};
export type Invoice={id:string;number:number;customerId:string;customerCode:string;customerName:string;date:string;total:string;received:string;notes:string};
export type Line={id:string;productCode:string;productName:string;cansPerBundle:number;bundles:number;rate:string;total:string};
export type Receipt={id:string;number:number;invoiceId:string;date:string;amount:string;method:string;notes:string};
export type InvoiceDetail=Invoice&{lines:Line[];receipts:Receipt[]};
export type LedgerEntry={id:string;date:string;kind:string;number:number;invoiceId:string;debit:string;credit:string;balance:string};
export type Ledger=Page<LedgerEntry>&{customer:{id:string;code:string;name:string};summary:{debit:string;credit:string;balance:string}};
function object(x:unknown):x is Record<string,unknown>{return x!==null&&typeof x==='object'&&!Array.isArray(x);}
function fail():never{throw new BusinessError(0,'Unexpected transaction response. Reload before submitting again.');}
function row(x:unknown){if(!object(x))return fail();return x;}
function strings(x:Record<string,unknown>,keys:string[]){return keys.every(k=>typeof x[k]==='string');}
function numbers(x:Record<string,unknown>,keys:string[]){return keys.every(k=>typeof x[k]==='number'&&Number.isSafeInteger(x[k]));}
function amounts(x:Record<string,unknown>,keys:string[]){return keys.every(k=>typeof x[k]==='string'&&/^\d+(?:\.\d{1,2})?$/.test(x[k] as string));}
function invoice(x:unknown):Invoice{const r=row(x);if(!strings(r,['id','customerId','customerCode','customerName','date','notes'])||!numbers(r,['number'])||!amounts(r,['total','received']))return fail();return r as Invoice;}
function receipt(x:unknown):Receipt{const r=row(x);if(!strings(r,['id','invoiceId','date','method','notes'])||!numbers(r,['number'])||!amounts(r,['amount']))return fail();return r as Receipt;}
function detail(x:unknown):InvoiceDetail{const r=row(x),base=invoice(r);if(!Array.isArray(r.lines)||!Array.isArray(r.receipts))return fail();return {...base,lines:r.lines.map(x=>{const l=row(x);if(!strings(l,['id','productCode','productName'])||!numbers(l,['cansPerBundle','bundles'])||!amounts(l,['rate','total']))return fail();return l as Line;}),receipts:r.receipts.map(receipt)};}
function price(x:unknown):Price{const r=row(x),p=row(r.product);if(!strings(r,['customerId','productId'])||!numbers(r,['revision'])||!amounts(r,['rate'])||!strings(p,['id','code','name'])||typeof p.isActive!=='boolean')return fail();return r as Price;}
function stock(x:unknown):Stock{const r=row(x);if(!strings(r,['id','code','name'])||!numbers(r,['cansPerBundle'])||typeof r.isActive!=='boolean')return fail();if(r.stock!==null){const s=row(r.stock);if(!numbers(s,['bundles','cansPerBundle']))return fail();}return r as Stock;}
function movement(x:unknown):Movement{const r=row(x);if(!strings(r,['id','productId','date','kind','notes'])||!numbers(r,['bundles','cansPerBundle'])||!(r.invoiceId===null||typeof r.invoiceId==='string'))return fail();return r as Movement;}
function entry(x:unknown):LedgerEntry{const r=row(x);if(!strings(r,['id','date','kind','invoiceId'])||!numbers(r,['number'])||!amounts(r,['debit','credit','balance']))return fail();return r as LedgerEntry;}
function parsePage<T>(x:unknown,parse:(x:unknown)=>T,page:number):Page<T>{const r=row(x),m=row(r.meta);if(!Array.isArray(r.data)||!numbers(m,['page','pageSize','total','totalPages'])||m.page!==page||m.pageSize!==20||Number(m.total)<0||m.totalPages!==Math.ceil(Number(m.total)/Number(m.pageSize))||r.data.length>Number(m.pageSize))return fail();return {data:r.data.map(parse),meta:m as Page<T>['meta']};}
async function list<T>(path:string,parse:(x:unknown)=>T,page:number,signal?:AbortSignal){return parsePage(await request(path+(path.includes('?')?'&':'?')+'page='+page+'&pageSize=20','GET',undefined,signal),parse,page);}
async function single<T>(path:string,parse:(x:unknown)=>T,method='GET',body?:object,signal?:AbortSignal){return parse(row(await request(path,method,body,signal)).data);}
const id=encodeURIComponent;
export const listPrices=(customerId:string,page:number,signal?:AbortSignal)=>list('/sales/prices/'+id(customerId),price,page,signal);
export async function savePrice(body:object){const r=row(row(await request('/sales/prices','PUT',body)).data);if(!strings(r,['customerId','productId'])||!numbers(r,['revision'])||!amounts(r,['rate']))return fail();return r;}
export const listStocks=(page:number,signal?:AbortSignal)=>list('/finished-stock',stock,page,signal);
export const listMovements=(productId:string,page:number,signal?:AbortSignal)=>list('/finished-stock/'+id(productId)+'/movements',movement,page,signal);
export const postOpening=(body:object)=>single('/finished-stock/opening',movement,'POST',body);
export const listInvoices=(page:number,customerId:string,signal?:AbortSignal)=>list('/sales/invoices'+(customerId?'?customerId='+id(customerId):''),invoice,page,signal);
export const getInvoice=(invoiceId:string,signal?:AbortSignal)=>single('/sales/invoices/'+id(invoiceId),detail,'GET',undefined,signal);
export const postInvoice=(body:object)=>single('/sales/invoices',detail,'POST',body);
export const postReceipt=(body:object)=>single('/sales/receipts',receipt,'POST',body);
export async function getLedger(customerId:string,page:number,signal?:AbortSignal):Promise<Ledger>{const x=row(await request('/sales/ledger/'+id(customerId)+'?page='+page+'&pageSize=20','GET',undefined,signal)),customer=row(x.customer),summary=row(x.summary);if(!strings(customer,['id','code','name'])||!amounts(summary,['debit','credit','balance']))return fail();return {...parsePage(x,entry,page),customer:customer as Ledger['customer'],summary:summary as Ledger['summary']};}

export async function getPrice(customerId:string,productId:string,signal?:AbortSignal){const x=row(await request('/sales/prices/'+id(customerId)+'/'+id(productId),'GET',undefined,signal)).data;if(x===null)return null;const r=row(x);if(!strings(r,['customerId','productId'])||!numbers(r,['revision'])||!amounts(r,['rate']))return fail();return r as Pick<Price,'customerId'|'productId'|'rate'|'revision'>;}
