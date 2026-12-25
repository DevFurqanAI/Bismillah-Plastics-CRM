import { z } from 'zod';
import { parseMoney,formatMoney } from '../common/utils/money.js';
import { parseBusinessDate,businessDateAt } from '../common/utils/business-date.js';
import { paginationSchema } from '../common/pagination/pagination.js';
import { invoiceTotal,receiptBalance } from './sales-math.js';
const id=z.uuid();
const money=z.string().regex(/^(?:0|[1-9][0-9]{0,11})(?:\.[0-9]{1,2})?$/).transform(s=>formatMoney(parseMoney(s)));
const positive=money.refine(s=>parseMoney(s)>0n);
const notes=z.string().trim().max(500).refine(s=>!/[\u0000-\u001f\u007f-\u009f]/u.test(s)).default('');
const date=z.string().refine(s=>{try{return parseBusinessDate(s)<=businessDateAt(new Date());}catch{return false;}});
const method=z.enum(['CASH','BANK']);
const qty=z.number().int().min(1).max(1000000);
export const priceSchema=z.strictObject({customerId:id,productId:id,rate:positive,expectedRevision:z.number().int().min(0).max(2147483646)});
export const stockSchema=z.strictObject({requestId:id,productId:id,bundles:qty,date,notes});
export const invoiceSchema=z.strictObject({requestId:id,customerId:id,date,notes,lines:z.array(z.strictObject({productId:id,bundles:qty,rate:positive})).min(1).max(100),received:money,method:method.optional()}).superRefine((v,ctx)=>{
 if(new Set(v.lines.map(l=>l.productId)).size!==v.lines.length)ctx.addIssue({code:'custom',path:['lines'],message:'Duplicate products'});
 try{receiptBalance(invoiceTotal(v.lines),v.received);if((parseMoney(v.received)>0n)!==Boolean(v.method))ctx.addIssue({code:'custom',path:['method'],message:'Specify method only for a receipt'});}catch{ctx.addIssue({code:'custom',path:['received'],message:'Invalid invoice total or receipt'});}
});
export const receiptSchema=z.strictObject({requestId:id,invoiceId:id,date,amount:positive,method,notes});
export const salesListSchema=paginationSchema.extend({customerId:id.optional()});
export const customerQuery=z.strictObject({customerId:id});
export type PriceInput=z.output<typeof priceSchema>;
export type StockInput=z.output<typeof stockSchema>;
export type InvoiceInput=z.output<typeof invoiceSchema>;
export type ReceiptInput=z.output<typeof receiptSchema>;
export type SalesQuery=z.output<typeof salesListSchema>;
