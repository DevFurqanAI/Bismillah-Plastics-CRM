import { Injectable } from '@nestjs/common';
import { createHash,randomUUID } from 'node:crypto';
import { DatabaseService } from '../database/database.service.js';
import type { Prisma } from '../generated/prisma/client.js';
import { ApiError } from '../common/http/api-error.js';
import { parseMoney,formatMoney } from '../common/utils/money.js';
import { paginated,paginationOffset,single,type Pagination } from '../common/pagination/pagination.js';
import { invoiceTotal } from './sales-math.js';
import type { PriceInput,StockInput,InvoiceInput,ReceiptInput,SalesQuery } from './sales.schemas.js';
const conflict=(code:string,message:string):never=>{throw new ApiError(code,message,409);};
const missing=():never=>{throw new ApiError('NOT_FOUND','Record not found.',404);};
const day=(s:string)=>new Date(s+'T00:00:00.000Z');
const detail={lines:{orderBy:{productCode:'asc' as const}},receipts:{orderBy:[{date:'asc' as const},{number:'asc' as const}]}};
type Tx=Prisma.TransactionClient;
// Row locks share the same rows as master updates. All sales acquire customer, then sorted product locks.
async function lockCustomer(tx:Tx,id:string){await tx.$queryRaw`SELECT id FROM customers WHERE id=${id}::uuid FOR UPDATE`;return await tx.customer.findUnique({where:{id}})??missing();}
async function lockProduct(tx:Tx,id:string){await tx.$queryRaw`SELECT id FROM products WHERE id=${id}::uuid FOR UPDATE`;return await tx.product.findUnique({where:{id}})??missing();}
function active(row:{isActive:boolean}){if(!row.isActive)conflict('INACTIVE_RECORD','Select active master records.');}
@Injectable()
export class SalesService {
 constructor(private readonly database:DatabaseService){}
 private db(){return this.database.requireClient();}
 // Same key, actor and normalized payload returns the original record. A changed payload is rejected.
 private async post<T>(kind:string,actorId:string,input:{requestId:string},create:(tx:Tx)=>Promise<string>,read:(tx:Tx,id:string)=>Promise<T>){
  const fingerprint=createHash('sha256').update(JSON.stringify(input)).digest('hex');
  return this.db().$transaction(async tx=>{
   await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${input.requestId},0))::text`;
   const prior=await tx.salesRequest.findUnique({where:{id:input.requestId}});
   if(prior){if(prior.kind!==kind||prior.actorId!==actorId||prior.fingerprint!==fingerprint)conflict('REQUEST_REUSED','This submission key is already used.');return single(await read(tx,prior.resultId));}
   const resultId=await create(tx);
   await tx.salesRequest.create({data:{id:input.requestId,kind,actorId,fingerprint,resultId}});
   return single(await read(tx,resultId));
  },{timeout:10000});
 }
 async prices(customerId:string,q:Pagination){const db=this.db(),where={customerId};const [rows,total]=await db.$transaction([db.customerPrice.findMany({where,include:{product:{select:{id:true,code:true,name:true,isActive:true}}},orderBy:{productId:'asc'},...paginationOffset(q)}),db.customerPrice.count({where})],{isolationLevel:'RepeatableRead'});return paginated(rows,q,total);}
 async price(customerId:string,productId:string){return single(await this.db().customerPrice.findUnique({where:{customerId_productId:{customerId,productId}}}));}
 async savePrice(input:PriceInput){return this.db().$transaction(async tx=>{
  active(await lockCustomer(tx,input.customerId));active(await lockProduct(tx,input.productId));
  const key={customerId:input.customerId,productId:input.productId};const where={customerId_productId:key};
  const prior=await tx.customerPrice.findUnique({where});
  if((prior?.revision??0)!==input.expectedRevision)conflict('STALE_RECORD','Price has changed; reload before saving.');
  return single(prior?await tx.customerPrice.update({where,data:{rate:input.rate,revision:{increment:1}}}):await tx.customerPrice.create({data:{...key,rate:input.rate}}));
 });}
 async stocks(q:Pagination){const db=this.db();const [rows,total]=await db.$transaction([db.product.findMany({select:{id:true,code:true,name:true,isActive:true,cansPerBundle:true,stock:true},orderBy:[{name:'asc'},{id:'asc'}],...paginationOffset(q)}),db.product.count()],{isolationLevel:'RepeatableRead'});return paginated(rows,q,total);}
 async movements(productId:string,q:Pagination){const db=this.db(),where={productId};const [rows,total]=await db.$transaction([db.stockMovement.findMany({where,orderBy:[{date:'desc'},{createdAt:'desc'},{id:'desc'}],...paginationOffset(q)}),db.stockMovement.count({where})],{isolationLevel:'RepeatableRead'});return paginated(rows,q,total);}
 opening(input:StockInput,actorId:string){return this.post('OPENING',actorId,input,async tx=>{
  const product=await lockProduct(tx,input.productId);active(product);
  if(await tx.finishedStock.findUnique({where:{productId:product.id}}))conflict('OPENING_EXISTS','Opening stock is already registered.');
  await tx.finishedStock.create({data:{productId:product.id,bundles:input.bundles,cansPerBundle:product.cansPerBundle}});
  return (await tx.stockMovement.create({data:{productId:product.id,requestId:input.requestId,date:day(input.date),kind:'OPENING',bundles:input.bundles,cansPerBundle:product.cansPerBundle,notes:input.notes,actorId}})).id;
 },(tx,id)=>tx.stockMovement.findUniqueOrThrow({where:{id}}));}
 async invoices(q:SalesQuery){const db=this.db(),where=q.customerId?{customerId:q.customerId}:{};const [rows,total]=await db.$transaction([db.saleInvoice.findMany({where,orderBy:[{date:'desc'},{number:'desc'}],...paginationOffset(q)}),db.saleInvoice.count({where})],{isolationLevel:'RepeatableRead'});return paginated(rows,q,total);}
 async invoice(id:string){return this.db().$transaction(async tx=>single(await tx.saleInvoice.findUnique({where:{id},include:detail})??missing()),{isolationLevel:'RepeatableRead'});}
 postInvoice(input:InvoiceInput,actorId:string){return this.post('INVOICE',actorId,input,async tx=>{
  const customer=await lockCustomer(tx,input.customerId);active(customer);
  const date=day(input.date),invoiceId=randomUUID();
  const items=[];
  // Reject backdated stock postings: historical stock cannot become negative by changing posting order.
  for(const line of [...input.lines].sort((a,b)=>a.productId.localeCompare(b.productId))){
   const p=await lockProduct(tx,line.productId);active(p);
   const stock=await tx.finishedStock.findUnique({where:{productId:p.id}});
   if(!stock||stock.bundles<line.bundles)conflict('INSUFFICIENT_STOCK',`Insufficient finished stock for ${p.code}.`);
   if(!stock||stock.cansPerBundle!==p.cansPerBundle)conflict('PACKAGING_CHANGED','Bundle size differs from existing stock.');
   const later=await tx.stockMovement.findFirst({where:{productId:p.id,date:{gt:date}},select:{id:true}});
   if(later)conflict('STOCK_DATE_CONFLICT','Invoice date precedes an existing stock movement.');
   const changed=await tx.finishedStock.updateMany({where:{productId:p.id,bundles:{gte:line.bundles}},data:{bundles:{decrement:line.bundles}}});
   if(!changed.count)conflict('INSUFFICIENT_STOCK','Stock changed; check available quantity.');
   items.push({productId:p.id,productCode:p.code,productName:p.name,cansPerBundle:p.cansPerBundle,bundles:line.bundles,rate:line.rate,total:formatMoney(parseMoney(line.rate)*BigInt(line.bundles))});
  }
  await tx.saleInvoice.create({data:{id:invoiceId,requestId:input.requestId,customerId:customer.id,customerCode:customer.code,customerName:customer.name,date,total:invoiceTotal(input.lines),received:input.received,notes:input.notes,actorId,lines:{create:items.map(({productId,...item})=>({...item,product:{connect:{id:productId}}}))}}});
  await tx.stockMovement.createMany({data:items.map(item=>({productId:item.productId,invoiceId,date,kind:'SALE',bundles:-item.bundles,cansPerBundle:item.cansPerBundle,actorId}))});
  if(input.method)await tx.saleReceipt.create({data:{requestId:input.requestId,invoiceId,date,amount:input.received,method:input.method,notes:'Receipt at invoice posting',actorId}});
  return invoiceId;
 },(tx,id)=>tx.saleInvoice.findUniqueOrThrow({where:{id},include:detail}));}
 receipt(input:ReceiptInput,actorId:string){return this.post('RECEIPT',actorId,input,async tx=>{
  await tx.$queryRaw`SELECT id FROM sale_invoices WHERE id=${input.invoiceId}::uuid FOR UPDATE`;
  const invoice=await tx.saleInvoice.findUnique({where:{id:input.invoiceId}})??missing();
  const date=day(input.date);
  if(date<invoice.date)conflict('RECEIPT_DATE','Receipt date cannot precede the invoice.');
  const received=parseMoney(invoice.received.toFixed(2))+parseMoney(input.amount);
  if(received>parseMoney(invoice.total.toFixed(2)))conflict('OVERPAYMENT','Receipt exceeds the outstanding invoice balance.');
  const row=await tx.saleReceipt.create({data:{requestId:input.requestId,invoiceId:invoice.id,date,amount:input.amount,method:input.method,notes:input.notes,actorId}});
  await tx.saleInvoice.update({where:{id:invoice.id},data:{received:formatMoney(received)}});
  return row.id;
 },(tx,id)=>tx.saleReceipt.findUniqueOrThrow({where:{id}}));}
 async ledger(customerId:string,q:Pagination){const db=this.db();return db.$transaction(async tx=>{
  const customer=await tx.customer.findUnique({where:{id:customerId},select:{id:true,code:true,name:true}})??missing();
  // A single snapshot for summary, chronological rows and count. Exact numeric text, not floating point.
  const totals=await tx.$queryRaw<{debit:string;credit:string;balance:string;count:number}[]>`SELECT COALESCE(sum(total),0)::text debit,COALESCE(sum(received),0)::text credit,COALESCE(sum(total-received),0)::text balance, (SELECT count(*)::int FROM sale_invoices i WHERE i.customer_id=${customerId}::uuid)+(SELECT count(*)::int FROM sale_receipts r JOIN sale_invoices i ON i.id=r.invoice_id WHERE i.customer_id=${customerId}::uuid) AS count FROM sale_invoices WHERE customer_id=${customerId}::uuid`;
  const rows=await tx.$queryRaw<{id:string;date:string;kind:string;number:number;invoiceId:string;debit:string;credit:string;balance:string}[]>`WITH entries AS (
   SELECT id,date,'INVOICE'::text kind,number,id invoice_id,total debit,0::numeric credit,created_at FROM sale_invoices WHERE customer_id=${customerId}::uuid
   UNION ALL SELECT r.id,r.date,'RECEIPT',r.number,r.invoice_id,0::numeric,r.amount,r.created_at FROM sale_receipts r JOIN sale_invoices i ON i.id=r.invoice_id WHERE i.customer_id=${customerId}::uuid
  ), running AS (SELECT *,sum(debit-credit) OVER (ORDER BY date,created_at,kind,number,id ROWS UNBOUNDED PRECEDING) balance FROM entries)
  SELECT id,date::text,kind,number,invoice_id AS "invoiceId",debit::text,credit::text,balance::text FROM running ORDER BY date,created_at,kind,number,id LIMIT ${q.pageSize} OFFSET ${(q.page-1)*q.pageSize}`;
  const summary=totals[0];return {...paginated(rows,q,summary.count),customer,summary:{debit:summary.debit,credit:summary.credit,balance:summary.balance}};
 },{isolationLevel:'RepeatableRead'});}
}
