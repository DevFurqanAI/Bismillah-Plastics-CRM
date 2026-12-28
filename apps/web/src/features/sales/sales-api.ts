import { BusinessError } from '../masters/master-api.ts';
import { page, resource, type Allocation, type Child, type IssuedAs, type Line as BaseLine } from '../erp/api.ts';
import { apiQuery } from '../../app/query-contract.ts';

import type { Variant } from '../masters/master-model.ts';
export type Price = {customerId: string; productId: string; rate: string; revision: number;
  product: {id: string; name: string; size: string; variant: Variant|null; isActive: boolean}};
export type Stock = {id: string; name: string; size: string; variant: Variant|null; isActive: boolean; lowStockThreshold: number|null; stock: null|{quantity: number}};
export type Movement = {id: string; productId: string; date: string; kind: string; quantity: number; cansPerBundle: number|null;
  notes: string; invoiceId: string|null; transactionId: string|null; actorId: string; actorName: string|null; createdAt: string};
export type Invoice = {id: string; number: number; customerId: string; customerName: string; date: string; total: string;
  subtotal: string|null; discount: string; charges: string; received: string; credited: string; notes: string;
  state: 'DRAFT'|'POSTED'|'CANCELLED'; cancelledOn: string|null; cancellationReason: string|null;
  reversal: {id: string; number: number}|null; reversesId: string|null; outstanding: string; acceptsPayment: boolean; reversible: boolean;
  effectiveStatus: 'DRAFT'|'CANCELLED'|'REVERSED'|'REVERSAL'|'PAID'|'PARTIALLY_PAID'|'UNPAID'};
export type Line = BaseLine & {cansPerBundle: number|null; unitCost: string|null};
export type Receipt = {id: string; number: number; invoiceId: string; date: string; amount: string; method: string;
  notes: string; reference: string; reversedOn: string|null; reversalReason: string|null; accountId: string|null; issuedAs: IssuedAs;
  account: {name: string}|null; invoice?: {customerName: string; number: number}};
export type InvoiceDetail = Invoice & {lines: Line[]; receipts: Receipt[]; allocations: Allocation[]; returns: Child[];
  returnStatus: 'NONE'|'PARTIAL'|'FULL'|null; acceptsReturn: boolean; issuedAs: IssuedAs};
const id = encodeURIComponent;
const amount = (value: unknown) => typeof value === 'string' && /^\d+(?:\.\d{1,2})?$/.test(value);
function validateInvoice<T extends Invoice>(value: T): T {
  if (!value || typeof value.id !== 'string' || typeof value.customerName !== 'string' || typeof value.date !== 'string'
    || !Number.isSafeInteger(value.number) || !amount(value.total) || !amount(value.received) ||
    !['POSTED','DRAFT','CANCELLED'].includes(value.state)) {
    throw new BusinessError(0, 'Unexpected invoice response. Reload before submitting again.');
  }
  return value;
}
function validateDetail(value: InvoiceDetail) {
  validateInvoice(value);
  if (!Array.isArray(value.lines) || !Array.isArray(value.receipts) || !Array.isArray(value.returns) || !Array.isArray(value.allocations) ||
      value.lines.some(line => !line || !Number.isSafeInteger(line.quantity) || !amount(line.rate) || !amount(line.total))) {
    throw new BusinessError(0, 'Unexpected invoice details. Reload before submitting again.');
  }
  return value;
}
export const listPrices = (customerId:string, number:number, signal?:AbortSignal, size = 20) =>
  page<Price>('/sales/prices/'+id(customerId)+apiQuery('/sales/prices',{page:number,pageSize:size}),signal);
export const savePrice = (body:object) => resource<Price>('/sales/prices','PUT',body);
export const getPrice = (customerId:string,productId:string,signal?:AbortSignal) =>
  resource<Pick<Price,'customerId'|'productId'|'rate'|'revision'>|null>('/sales/prices/'+id(customerId)+'/'+id(productId),'GET',undefined,signal);
export const listStocks = (number:number, size:number, signal?:AbortSignal, filters?:{search:string;status:string;variant:string;direction:string}) => page<Stock>('/finished-stock'+apiQuery('/finished-stock',{page:number,pageSize:size,...filters}),signal);
export const listMovements = (productId:string, number:number, size:number, signal?:AbortSignal, range?:{from:string;to:string}) =>
  page<Movement>('/finished-stock/'+id(productId)+'/movements'+apiQuery('/finished-stock/movements',{page:number,pageSize:size,...range}),signal);
export const postOpening = (body:object) => resource<Movement>('/finished-stock/opening','POST',body);
export const listInvoices = (number:number,size:number,customerId:string,from:string,to:string,signal?:AbortSignal,more?:{sort:string;direction:string;search:string;status:string}) =>
  page<Invoice>('/sales/invoices'+apiQuery('/sales/invoices',{page:number,pageSize:size,customerId,from,to,...more}),signal).then(result=>({...result,data:result.data.map(validateInvoice)}));
export const getInvoice = (invoiceId:string,signal?:AbortSignal) => resource<InvoiceDetail>('/sales/invoices/'+id(invoiceId),'GET',undefined,signal).then(validateDetail);
export const postInvoice = (body:object) => resource<InvoiceDetail>('/sales/invoices','POST',body).then(validateDetail);
export const postReceipt = (body:object) => resource<Receipt>('/sales/receipts','POST',body);
export const listReceipts = (number:number,size:number,customerId:string,from:string,to:string,signal?:AbortSignal,more?:{sort:string;direction:string;search:string;status:string}) =>
  page<Receipt>('/sales/receipts'+apiQuery('/sales/receipts',{page:number,pageSize:size,customerId,from,to,...more}),signal);
export const getReceipt = (receiptId:string,signal?:AbortSignal) => resource<Receipt>('/sales/receipts/'+id(receiptId),'GET',undefined,signal);
