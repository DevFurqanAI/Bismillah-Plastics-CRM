import { documentNumber, literalSearch } from '../masters/master.schemas.js';
import { Injectable } from '@nestjs/common';
import type { Prisma } from '../generated/prisma/client.js';
import { DatabaseService } from '../database/database.service.js';
import { formatMoney, parseMoney } from '../common/utils/money.js';
import { variantWhere } from '../masters/master.service.js';
import { productIds, productLabel } from '../common/utils/search.js';
import { paginated, paginationOffset, single } from '../common/pagination/pagination.js';
import { active, checkAccount, conflict, day, documentStatus, found, issuedAs, lockedProduct as lockProduct, moveStock, paymentAccount, post, totals, type Tx } from '../erp/posting.js';
import { childDetail, moneyOf, returnedOf, returnStatus, standingReturns, viewAllocation, viewChildren } from '../erp/settlement.js';
import type { PostingInput, ReversalInput } from '../erp/erp.schemas.js';
import type { PriceInput, StockInput, StockQuery, InvoiceInput, InvoiceQuery, MovementQuery, PriceQuery, ReceiptInput, ReceiptQuery } from './sales.schemas.js';

const detail = {lines: {orderBy: {productName: 'asc' as const}, include: {returnLines: standingReturns}},
  returns: childDetail, allocations: {orderBy: [{createdAt: 'asc' as const}, {id: 'asc' as const}], include: {source: {select: {id: true, number: true, kind: true}},
    invoice: {select: {id: true, number: true}}, document: {select: {id: true, number: true, kind: true}}}}, receipts: {orderBy: [{date: 'asc' as const}, {number: 'asc' as const}],
  include: {account: {select: {name: true}}}}, reversal: {select: {id: true, number: true}}};
type Stated = {state: string; reversesId: string | null; reversal: unknown; total: Prisma.Decimal; received: Prisma.Decimal; credited: Prisma.Decimal};
const withStatus = <T extends Stated>(row: T) => ({...row, ...documentStatus(row, moneyOf(row.total), moneyOf(row.received) + moneyOf(row.credited))});
/// Rows from before the unit cutover count bundles in `quantity`; the size of
/// the bundle is kept beside them. `units` is the same amount in single units.
const withUnits = <T extends {quantity: number; cansPerBundle: number | null}>(row: T) => ({...row, units: row.quantity * (row.cansPerBundle ?? 1)});
const readInvoice = async (tx: Pick<Tx, 'saleInvoice'>, id: string) => {
  const row = found(await tx.saleInvoice.findUnique({where: {id}, include: detail}));
  const lines = row.lines.map(({returnLines, ...line}) => ({...withUnits(line), returned: returnedOf({returnLines})}));
  const status = withStatus(row), live = row.state === 'POSTED' && !row.reversesId && !row.reversal, returns = viewChildren(row.returns);
  return {...status, reversible: status.reversible && !returns.some(child => !child.reversed), lines, returns, allocations: row.allocations.map(viewAllocation),
    returnStatus: live ? returnStatus(lines) : null, acceptsReturn: live && lines.some(line => !line.cansPerBundle && line.returned < line.quantity)};
};
const live = {state: 'POSTED' as const, reversesId: null, reversal: null};
const readReceipt = (tx: Tx, id: string) => tx.saleReceipt.findUniqueOrThrow({where: {id}, include: {
  account: {select: {name: true}}, invoice: {select: {customerName: true, number: true}},
}});
async function lockCustomer(tx: Tx, id: string) {
  await tx.$queryRaw`SELECT id FROM customers WHERE id = ${id}::uuid FOR UPDATE`;
  return found(await tx.customer.findUnique({where: {id}}));
}
async function recordReceipt(tx: Tx, input: ReceiptInput, actorId: string) {
  const invoice = found(await tx.saleInvoice.findUnique({where: {id: input.invoiceId}, include: {customer: true, reversal: {select: {id: true}}}}));
  const date = day(input.date);
  if (invoice.state !== 'POSTED' || invoice.reversesId || invoice.reversal) {
    conflict('INVALID_STATE', 'Only issued invoices that have not been reversed can accept payments.');
  }
  if (date < invoice.date) conflict('RECEIPT_DATE', 'Receipt date cannot precede the invoice.');
  const received = parseMoney(invoice.received.toFixed(2)) + parseMoney(input.amount);
  if (received + moneyOf(invoice.credited) > moneyOf(invoice.total)) conflict('OVERPAYMENT', 'Receipt exceeds the outstanding invoice balance.');
  const account = await paymentAccount(tx, input.accountId, date);
  const row = await tx.saleReceipt.create({data: {...input, date, method: account.kind, actorId, issuedAs: await issuedAs(tx, invoice.customer)}});
  await tx.saleInvoice.update({where: {id: invoice.id}, data: {received: formatMoney(received)}});
  return row.id;
}
async function issueInvoice(tx: Tx, id: string, input: {requestId: string; paid: string; accountId?: string}, actorId: string) {
  const invoice = found(await tx.saleInvoice.findUnique({where: {id}, include: detail}));
  if (invoice.state !== 'DRAFT') conflict('INVALID_STATE', 'Only draft invoices can be issued.');
  const customer = active(await lockCustomer(tx, invoice.customerId));
  for (const item of [...invoice.lines].sort((a, b) => a.productId.localeCompare(b.productId))) {
    const product = await lockProduct(tx, item.productId);
    await moveStock(tx, {productId: item.productId, quantity: -item.quantity, date: invoice.date, kind: 'SALE', invoiceId: id, actorId});
    await tx.saleLine.update({where: {id: item.id}, data: {unitCost: product.costPrice}});
  }
  await tx.saleInvoice.update({where: {id}, data: {state: 'POSTED', postedAt: new Date(), postedBy: actorId, customerName: customer.name, issuedAs: await issuedAs(tx, customer)}});
  if (input.accountId) await recordReceipt(tx, {requestId: input.requestId, invoiceId: id, date: invoice.date.toISOString().slice(0,10),
    amount: input.paid, accountId: input.accountId, notes: 'Paid at issue', reference: ''}, actorId);
}
@Injectable()
export class SalesService {
 constructor(private readonly database: DatabaseService) {}
 private db() { return this.database.requireClient(); }
 async prices(customerId:string,q:PriceQuery){const db=this.db(),where={customerId,rate:{not:null},
  productId:q.search?{in:await productIds(db,q.search)}:undefined};const [rows,total]=await db.$transaction([db.customerPrice.findMany({where,include:{product:{select:{id:true,name:true,size:true,variant:true,isActive:true}}},orderBy:{productId:'asc'},...paginationOffset(q)}),db.customerPrice.count({where})],{isolationLevel:'RepeatableRead'});return paginated(rows,q,total);}
 async price(customerId:string,productId:string){return single(await this.db().customerPrice.findFirst({where:{customerId,productId,rate:{not:null}}}));}
 async savePrice(input:PriceInput,actorId:string){return this.db().$transaction(async tx=>{
  active(await lockCustomer(tx,input.customerId));active(await lockProduct(tx,input.productId));
  const key={customerId:input.customerId,productId:input.productId};const where={customerId_productId:key};
  const prior=await tx.customerPrice.findUnique({where});
  if((prior?.rate ? prior.revision : 0)!==input.expectedRevision)conflict('STALE_RECORD','Price has changed; reload before saving.');
  await tx.businessAudit.create({data:{actorId,subjectId:input.customerId,action:'CUSTOMER_PRICE_SET'}});
  return single(prior?await tx.customerPrice.update({where,data:{rate:input.rate,revision:{increment:1}}}):await tx.customerPrice.create({data:{...key,rate:input.rate}}));
 });}
 async stocks(q:StockQuery) {
  const db=this.db();
  const where={isActive:q.status==='all'?undefined:q.status==='active',
    ...variantWhere(q.variant),id:q.search?{in:await productIds(db,q.search)}:undefined};
  const [rows,total]=await db.$transaction([
    db.product.findMany({where,select:{id:true,name:true,size:true,variant:true,isActive:true,lowStockThreshold:true,stock:{select:{quantity:true}}},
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
 async movements(productId:string,q:MovementQuery){
  const db=this.db(),where={productId,date:{gte:q.from?day(q.from):undefined,lte:q.to?day(q.to):undefined}};
  const [rows,total]=await db.$transaction([db.stockMovement.findMany({where,orderBy:[{date:'desc'},{createdAt:'desc'},{id:'desc'}],...paginationOffset(q)}),db.stockMovement.count({where})],{isolationLevel:'RepeatableRead'});
  const actors=await db.appUser.findMany({where:{id:{in:[...new Set(rows.map(row=>row.actorId))]}},select:{id:true,displayName:true}});
  const names=new Map(actors.map(row=>[row.id,row.displayName]));
  return paginated(rows.map(row=>({...withUnits(row),actorName:names.get(row.actorId)??null})),q,total);
 }

 opening(input: StockInput, actorId: string) {
  return post(this.db(), 'STOCK_OPENING', actorId, 'stock.write', input, async tx =>
    (await moveStock(tx, {...input, date: day(input.date), actorId, kind: 'OPENING'})).id,
    (tx, id) => tx.stockMovement.findUniqueOrThrow({where: {id}}));
 }

 async invoices(q: InvoiceQuery) {
  const db = this.db();
  const total = db.saleInvoice.fields.total, number = documentNumber(q.search);
  const status: Prisma.SaleInvoiceWhereInput = q.status === undefined ? {}
    : q.status === 'DRAFT' || q.status === 'CANCELLED' ? {state: q.status}
    : q.status === 'REVERSAL' ? {reversesId: {not: null}}
    : q.status === 'REVERSED' ? {reversal: {isNot: null}}
    : {...live, settled: {OPEN: {lt: total}, UNPAID: {equals: 0}, PARTIALLY_PAID: {gt: 0, lt: total}, PAID: {gte: total}}[q.status]};
  const where: Prisma.SaleInvoiceWhereInput = {customerId: q.customerId, date: {gte: q.from ? day(q.from) : undefined, lte: q.to ? day(q.to) : undefined},
    AND: [status, q.search ? {OR: [{customerName: {contains: literalSearch(q.search), mode: 'insensitive'}},
      {notes: {contains: literalSearch(q.search), mode: 'insensitive'}}, ...(number ? [{number}] : [])]} : {}]};
  const [rows, count] = await db.$transaction([
    db.saleInvoice.findMany({where, omit: {issuedAs: true}, include: {reversal: {select: {id: true, number: true}}},
      orderBy: [{[q.sort==='amount'?'total':q.sort]:q.direction}, {number: 'desc'}], ...paginationOffset(q)}),
    db.saleInvoice.count({where}),
  ], {isolationLevel: 'RepeatableRead'});
  return paginated(rows.map(withStatus), q, count);
 }

 async invoice(id: string) {
  return single(await readInvoice(this.db(), id));
 }

 postInvoice(input: InvoiceInput, actorId: string) {
  return post(this.db(), 'SALE_CREATE', actorId, 'sales.write', input, async tx => {
    const customer = active(await lockCustomer(tx, input.customerId));
    const items = [];
    for (const line of [...input.lines].sort((a,b) => a.productId.localeCompare(b.productId))) {
      const p = active(await lockProduct(tx, line.productId));
      items.push({...line, productName: productLabel(p), total: formatMoney(parseMoney(line.rate) * BigInt(line.quantity))});
    }
    const {subtotal, discount, charges, amount} = totals(input.lines.map(line => BigInt(line.quantity) * parseMoney(line.rate)), input.discount, input.charges);
    const invoice = await tx.saleInvoice.create({data: {requestId: input.requestId, customerId: customer.id,
      customerName: customer.name, state: 'DRAFT', date: day(input.date), subtotal, discount, charges,
      total: amount, notes: input.notes, actorId, lines: {create: items}}});
    if (!input.draft) await issueInvoice(tx, invoice.id, {...input, paid: input.received}, actorId);
    return invoice.id;
  }, readInvoice);
 }

 issue(id: string, input: PostingInput, actorId: string) {
  return post(this.db(), 'SALE_ISSUE:' + id, actorId, 'sales.write', input, async tx => {
    await issueInvoice(tx, id, input, actorId);
    return id;
  }, readInvoice);
 }

 cancel(id: string, input: ReversalInput, actorId: string) {
  return post(this.db(), 'SALE_CANCEL:' + id, actorId, 'sales.write', input, async tx => {
    const sale = found(await tx.saleInvoice.findUnique({where: {id}, include: detail}));
    if (sale.state === 'CANCELLED' || sale.reversesId || sale.reversal) {
      conflict('INVALID_STATE', 'This invoice has already been cancelled or reversed.');
    }
    const date = day(input.date);
    if (date < sale.date) conflict('REVERSAL_DATE', 'The cancellation date cannot precede the invoice.');
    if (sale.state === 'DRAFT') {
      await tx.saleInvoice.update({where: {id}, data: {state: 'CANCELLED', cancelledBy: actorId, cancelledOn: date, cancellationReason: input.notes}});
      return id;
    }
    if (parseMoney(sale.received.toFixed(2)) > 0n) conflict('PAYMENTS_EXIST', 'Reverse invoice receipts first.');
    if (sale.returns.some(row => !row.reversesId && !row.reversal)) conflict('RETURNS_EXIST', 'Reverse the returns against this invoice first.');
    if (moneyOf(sale.credited) > 0n) conflict('ALLOCATIONS_EXIST', 'Remove the payments allocated to this invoice first.');
    if (sale.returns.some(row => row.date > date) || sale.allocations.some(row => row.releasedOn! > date)) {
      conflict('REVERSAL_DATE', 'The cancellation date cannot precede a return or allocation of this invoice.');
    }
    if (sale.receipts.some(receipt => receipt.date > date || (receipt.reversedOn && receipt.reversedOn > date))) {
      conflict('REVERSAL_DATE', 'The cancellation date cannot precede an invoice receipt or receipt reversal.');
    }
    const reversal = await tx.saleInvoice.create({data: {
      requestId: input.requestId, customerId: sale.customerId, customerName: sale.customerName, date, issuedAs: await issuedAs(tx, await tx.customer.findUnique({where: {id: sale.customerId}})),
      subtotal: sale.subtotal, discount: sale.discount, charges: sale.charges, total: sale.total,
      state: 'POSTED', postedAt: new Date(), postedBy: actorId, notes: input.notes, actorId, reversesId: sale.id,
      lines: {create: sale.lines.map(line => ({productId: line.productId, productName: line.productName,
        // Keeps the original's unit of measure: a legacy line counts bundles.
        cansPerBundle: line.cansPerBundle, quantity: -line.quantity, rate: line.rate, total: line.total, unitCost: line.unitCost}))},
    }});
    for (const line of [...sale.lines].sort((a,b) => a.productId.localeCompare(b.productId))) {
      const quantity = line.quantity * (line.cansPerBundle ?? 1);
      await moveStock(tx, {productId: line.productId, quantity, date, kind: 'SALE_RETURN', invoiceId: reversal.id, actorId, notes: input.notes}, true);
    }
    return reversal.id;
  }, readInvoice);
 }

 receipt(input: ReceiptInput, actorId: string) {
  return post(this.db(), 'SALE_RECEIPT', actorId, 'sales.write', input, tx => recordReceipt(tx, input, actorId), readReceipt);
 }

 async receipts(q: ReceiptQuery) {
  const db = this.db(), number = documentNumber(q.search);
  const contains = {contains: literalSearch(q.search), mode: 'insensitive' as const};
  const where: Prisma.SaleReceiptWhereInput = {invoiceId: q.invoiceId, invoice: {customerId: q.customerId},
    reversedOn: q.status && (q.status === 'REVERSED' ? {not: null} : null),
    date: {gte: q.from ? day(q.from) : undefined, lte: q.to ? day(q.to) : undefined},
    ...(q.search ? {OR: [{reference: contains}, {notes: contains}, {invoice: {customerName: contains}},
      ...(number ? [{number}, {invoice: {number}}] : [])]} : {})};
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
  return post(this.db(), 'SALE_RECEIPT_REVERSE:' + id, actorId, 'sales.write', input, async tx => {
    const receipt = found(await tx.saleReceipt.findUnique({where: {id}, include: {invoice: true}}));
    const date = day(input.date);
    if (receipt.reversedOn || date < receipt.date || receipt.invoice.state !== 'POSTED') {
      conflict('INVALID_STATE', 'Only unreversed receipts can be reversed, on or after their date.');
    }
    await tx.saleReceipt.update({where: {id}, data: {reversedOn: date, reversedAt: new Date(), reversedBy: actorId, reversalReason: input.notes}});
    await tx.saleInvoice.update({where: {id: receipt.invoiceId}, data: {received: {decrement: receipt.amount}}});
    // Receipts from before payment accounts existed name none. They never
    // entered an account balance, so reversing one must not leave one either:
    // only the customer ledger and the invoice change.
    await checkAccount(tx, receipt.accountId);
    return id;
  }, readReceipt);
 }
}
