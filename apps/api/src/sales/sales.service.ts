import { literalSearch } from '../masters/master.schemas.js';
import { Injectable } from '@nestjs/common';
import { DatabaseService } from '../database/database.service.js';
import { formatMoney, parseMoney } from '../common/utils/money.js';
import { paginated, paginationOffset, single, type Pagination } from '../common/pagination/pagination.js';
import { active, checkAccount, conflict, day, found, lockedProduct as lockProduct, moveStock, paymentAccount, post, totals, type Tx } from '../erp/posting.js';
import type { PostingInput, ReversalInput } from '../erp/erp.schemas.js';
import type { PriceInput, StockInput, StockQuery, InvoiceInput, ReceiptInput, SalesQuery } from './sales.schemas.js';

const detail = {lines: {orderBy: {productName: 'asc' as const}}, receipts: {orderBy: [{date: 'asc' as const}, {number: 'asc' as const}],
  include: {account: {select: {name: true}}}}, reversal: {select: {id: true, number: true}}};
const readInvoice = (tx: Tx, id: string) => tx.saleInvoice.findUniqueOrThrow({where: {id}, include: detail});
const readReceipt = (tx: Tx, id: string) => tx.saleReceipt.findUniqueOrThrow({where: {id}, include: {
  account: {select: {name: true}}, invoice: {select: {customerName: true, number: true}},
}});
async function lockCustomer(tx: Tx, id: string) {
  await tx.$queryRaw`SELECT id FROM customers WHERE id = ${id}::uuid FOR UPDATE`;
  return found(await tx.customer.findUnique({where: {id}}));
}
async function recordReceipt(tx: Tx, input: ReceiptInput, actorId: string) {
  const invoice = found(await tx.saleInvoice.findUnique({where: {id: input.invoiceId}}));
  const date = day(input.date);
  if (invoice.state !== 'POSTED') conflict('INVALID_STATE', 'Only issued invoices can accept payments.');
  if (date < invoice.date) conflict('RECEIPT_DATE', 'Receipt date cannot precede the invoice.');
  const received = parseMoney(invoice.received.toFixed(2)) + parseMoney(input.amount);
  if (received > parseMoney(invoice.total.toFixed(2))) conflict('OVERPAYMENT', 'Receipt exceeds the outstanding invoice balance.');
  const account = await paymentAccount(tx, input.accountId, date);
  const row = await tx.saleReceipt.create({data: {...input, date, method: account.kind, actorId}});
  await tx.saleInvoice.update({where: {id: invoice.id}, data: {received: formatMoney(received)}});
  return row.id;
}
async function issueInvoice(tx: Tx, id: string, input: {requestId: string; paid: string; accountId?: string}, actorId: string) {
  const invoice = found(await tx.saleInvoice.findUnique({where: {id}, include: detail}));
  if (invoice.state !== 'DRAFT') conflict('INVALID_STATE', 'Only draft invoices can be issued.');
  active(await lockCustomer(tx, invoice.customerId));
  for (const item of [...invoice.lines].sort((a, b) => a.productId.localeCompare(b.productId))) {
    const product = await lockProduct(tx, item.productId);
    await moveStock(tx, {productId: item.productId, quantity: -item.quantity, date: invoice.date, kind: 'SALE', invoiceId: id, actorId});
    await tx.saleLine.update({where: {id: item.id}, data: {unitCost: product.costPrice}});
  }
  await tx.saleInvoice.update({where: {id}, data: {state: 'POSTED', postedAt: new Date(), postedBy: actorId}});
  if (input.accountId) await recordReceipt(tx, {requestId: input.requestId, invoiceId: id, date: invoice.date.toISOString().slice(0,10),
    amount: input.paid, accountId: input.accountId, notes: 'Paid at issue', reference: ''}, actorId);
}
@Injectable()
export class SalesService {
 constructor(private readonly database: DatabaseService) {}
 private db() { return this.database.requireClient(); }
 async prices(customerId:string,q:Pagination){const db=this.db(),where={customerId,rate:{not:null}};const [rows,total]=await db.$transaction([db.customerPrice.findMany({where,include:{product:{select:{id:true,code:true,name:true,isActive:true}}},orderBy:{productId:'asc'},...paginationOffset(q)}),db.customerPrice.count({where})],{isolationLevel:'RepeatableRead'});return paginated(rows,q,total);}
 async price(customerId:string,productId:string){return single(await this.db().customerPrice.findFirst({where:{customerId,productId,rate:{not:null}}}));}
 async savePrice(input:PriceInput){return this.db().$transaction(async tx=>{
  active(await lockCustomer(tx,input.customerId));active(await lockProduct(tx,input.productId));
  const key={customerId:input.customerId,productId:input.productId};const where={customerId_productId:key};
  const prior=await tx.customerPrice.findUnique({where});
  if((prior?.rate ? prior.revision : 0)!==input.expectedRevision)conflict('STALE_RECORD','Price has changed; reload before saving.');
  return single(prior?await tx.customerPrice.update({where,data:{rate:input.rate,revision:{increment:1}}}):await tx.customerPrice.create({data:{...key,rate:input.rate}}));
 });}
 async stocks(q:StockQuery) {
  const db=this.db();
  const where={isActive:q.status==='all'?undefined:q.status==='active',
    name:q.search?{contains:literalSearch(q.search),mode:'insensitive' as const}:undefined};
  const [rows,total]=await db.$transaction([
    db.product.findMany({where,select:{id:true,name:true,isActive:true,lowStockThreshold:true,stock:{select:{quantity:true}}},
      orderBy:[{name:q.direction},{id:'asc'}],...paginationOffset(q)}),
    db.product.count({where}),
  ],{isolationLevel:'RepeatableRead'});
  return paginated(rows,q,total);
 }
 /// Stock history with the recording user resolved to a name.
 ///
 /// actorId is an app_users id with no relation declared on the movement, so
 /// the names are looked up for the page being shown. A null name means the
 /// account was removed; the clients say so rather than printing a bare id.
 async movements(productId:string,q:Pagination){
  const db=this.db(),where={productId};
  const [rows,total]=await db.$transaction([db.stockMovement.findMany({where,orderBy:[{date:'desc'},{createdAt:'desc'},{id:'desc'}],...paginationOffset(q)}),db.stockMovement.count({where})],{isolationLevel:'RepeatableRead'});
  const actors=await db.appUser.findMany({where:{id:{in:[...new Set(rows.map(row=>row.actorId))]}},select:{id:true,displayName:true}});
  const names=new Map(actors.map(row=>[row.id,row.displayName]));
  return paginated(rows.map(row=>({...row,actorName:names.get(row.actorId)??null})),q,total);
 }

 opening(input: StockInput, actorId: string) {
  return post(this.db(), 'STOCK_OPENING', actorId, input, async tx =>
    (await moveStock(tx, {...input, date: day(input.date), actorId, kind: 'OPENING'})).id,
    (tx, id) => tx.stockMovement.findUniqueOrThrow({where: {id}}));
 }

 async invoices(q: SalesQuery) {
  const db = this.db();
  const where = {customerId: q.customerId, date: {gte: q.from ? day(q.from) : undefined, lte: q.to ? day(q.to) : undefined}};
  const [rows, total] = await db.$transaction([
    db.saleInvoice.findMany({where, include: {reversal: {select: {id: true, number: true}}},
      orderBy: [{[q.sort==='amount'?'total':q.sort]:q.direction}, {number: 'desc'}], ...paginationOffset(q)}),
    db.saleInvoice.count({where}),
  ], {isolationLevel: 'RepeatableRead'});
  return paginated(rows, q, total);
 }

 async invoice(id: string) {
  return single(found(await this.db().saleInvoice.findUnique({where: {id}, include: detail})));
 }

 postInvoice(input: InvoiceInput, actorId: string) {
  return post(this.db(), 'SALE_CREATE', actorId, input, async tx => {
    const customer = active(await lockCustomer(tx, input.customerId));
    const items = [];
    for (const line of [...input.lines].sort((a,b) => a.productId.localeCompare(b.productId))) {
      const p = active(await lockProduct(tx, line.productId));
      items.push({...line, productName: p.name, total: formatMoney(parseMoney(line.rate) * BigInt(line.quantity))});
    }
    const {subtotal, discount, charges, amount} = totals(input.lines, input.discount, input.charges);
    const invoice = await tx.saleInvoice.create({data: {requestId: input.requestId, customerId: customer.id,
      customerName: customer.name, state: 'DRAFT', date: day(input.date), subtotal, discount, charges,
      total: amount, notes: input.notes, actorId, lines: {create: items}}});
    if (!input.draft) await issueInvoice(tx, invoice.id, {...input, paid: input.received}, actorId);
    return invoice.id;
  }, readInvoice);
 }

 issue(id: string, input: PostingInput, actorId: string) {
  return post(this.db(), 'SALE_ISSUE:' + id, actorId, input, async tx => {
    await issueInvoice(tx, id, input, actorId);
    return id;
  }, readInvoice);
 }

 cancel(id: string, input: ReversalInput, actorId: string) {
  return post(this.db(), 'SALE_CANCEL:' + id, actorId, input, async tx => {
    const sale = found(await tx.saleInvoice.findUnique({where: {id}, include: detail}));
    if (sale.state === 'CANCELLED' || sale.reversal) conflict('INVALID_STATE', 'This invoice has already been cancelled or reversed.');
    const date = day(input.date);
    if (date < sale.date) conflict('REVERSAL_DATE', 'The cancellation date cannot precede the invoice.');
    if (sale.state === 'DRAFT') {
      await tx.saleInvoice.update({where: {id}, data: {state: 'CANCELLED', cancelledBy: actorId, cancelledOn: date, cancellationReason: input.notes}});
      return id;
    }
    if (parseMoney(sale.received.toFixed(2)) > 0n) conflict('PAYMENTS_EXIST', 'Reverse invoice receipts first.');
    if (sale.receipts.some(receipt => receipt.date > date || (receipt.reversedOn && receipt.reversedOn > date))) {
      conflict('REVERSAL_DATE', 'The cancellation date cannot precede an invoice receipt or receipt reversal.');
    }
    const reversal = await tx.saleInvoice.create({data: {
      requestId: input.requestId, customerId: sale.customerId, customerName: sale.customerName, date,
      subtotal: sale.subtotal, discount: sale.discount, charges: sale.charges, total: sale.total,
      state: 'POSTED', postedAt: new Date(), postedBy: actorId, notes: input.notes, actorId, reversesId: sale.id,
      lines: {create: sale.lines.map(line => ({productId: line.productId, productName: line.productName,
        quantity: -line.quantity, rate: line.rate, total: line.total, unitCost: line.unitCost}))},
    }});
    for (const line of [...sale.lines].sort((a,b) => a.productId.localeCompare(b.productId))) {
      const quantity = line.quantity * (line.cansPerBundle ?? 1);
      await moveStock(tx, {productId: line.productId, quantity, date, kind: 'SALE_RETURN', invoiceId: reversal.id, actorId, notes: input.notes}, true);
    }
    return reversal.id;
  }, readInvoice);
 }

 receipt(input: ReceiptInput, actorId: string) {
  return post(this.db(), 'SALE_RECEIPT', actorId, input, tx => recordReceipt(tx, input, actorId), readReceipt);
 }

 async receipts(q: SalesQuery) {
  const db = this.db();
  const where = {invoice: {customerId: q.customerId}, date: {gte: q.from ? day(q.from) : undefined, lte: q.to ? day(q.to) : undefined}};
  const [rows, total] = await db.$transaction([
    db.saleReceipt.findMany({where, include: {account: {select: {name: true}}, invoice: {select: {customerName: true, number: true}}},
      orderBy: [{[q.sort]:q.direction}, {number: 'desc'}], ...paginationOffset(q)}),
    db.saleReceipt.count({where}),
  ], {isolationLevel: 'RepeatableRead'});
  return paginated(rows, q, total);
 }

 async getReceipt(id: string) {
  return single(found(await this.db().saleReceipt.findUnique({where: {id},
    include: {account: {select: {name: true}}, invoice: {select: {customerName: true, number: true}}}})));
 }

 reverseReceipt(id: string, input: ReversalInput, actorId: string) {
  return post(this.db(), 'SALE_RECEIPT_REVERSE:' + id, actorId, input, async tx => {
    const receipt = found(await tx.saleReceipt.findUnique({where: {id}, include: {invoice: true}}));
    const date = day(input.date);
    if (receipt.reversedOn || date < receipt.date || receipt.invoice.state !== 'POSTED' || !receipt.accountId) {
      conflict('INVALID_STATE', 'Only unreversed receipts with a payment account can be reversed on or after their date.');
    }
    await tx.saleReceipt.update({where: {id}, data: {reversedOn: date, reversedBy: actorId, reversalReason: input.notes}});
    await tx.saleInvoice.update({where: {id: receipt.invoiceId}, data: {received: {decrement: receipt.amount}}});
    await checkAccount(tx, receipt.accountId);
    return id;
  }, readReceipt);
 }
}
