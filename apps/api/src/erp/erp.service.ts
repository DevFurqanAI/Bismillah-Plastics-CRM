import { Injectable } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client.js';
import { DatabaseService } from '../database/database.service.js';
import { formatMoney, parseMoney } from '../common/utils/money.js';
import { paginated, paginationOffset, single } from '../common/pagination/pagination.js';
import { literalSearch } from '../masters/master.schemas.js';
import { active, checkAccount, conflict, day, found, lockedProduct, moveStock, paymentAccount, post, totals, type Tx } from './posting.js';
import type { LedgerQuery, Listing, PostingInput, ReversalInput, TransactionInput } from './erp.schemas.js';

const detail = {
  lines: {orderBy: {productName: 'asc' as const}},
  category: {select: {name: true}}, employee: {select: {name: true}},
  incoming: {select: {name: true}}, outgoing: {select: {name: true}},
  payments: {where: {state: 'POSTED' as const}, select: {id: true, number: true, amount: true, reversesId: true, date: true}},
  reversal: {select: {id: true, number: true}},
};
const moneyOf = (amount: Prisma.Decimal) => parseMoney(amount.toFixed(2));
type Billable = {kind: string; amount: Prisma.Decimal; payments: {amount: Prisma.Decimal; reversesId: string | null}[]};
function withOutstanding<T extends Billable>(row: T) {
  if (row.kind !== 'PURCHASE') return {...row, outstanding: null, status: null};
  const paid = row.payments.reduce((sum, p) => sum + moneyOf(p.amount) * (p.reversesId ? -1n : 1n), 0n);
  const balance = moneyOf(row.amount) - paid;
  const status = balance <= 0n ? 'PAID' : paid > 0n ? 'PARTIALLY_PAID' : 'UNPAID';
  return {...row, outstanding: formatMoney(balance), status};
}
const readTransaction = async (tx: Tx, id: string) => withOutstanding(await tx.businessTransaction.findUniqueOrThrow({where: {id}, include: detail}));
const dateRange = (q: {from?: string; to?: string}) => ({gte: q.from ? day(q.from) : undefined, lte: q.to ? day(q.to) : undefined});

async function supplierPayment(tx: Tx, input: {
  supplierId: string; partyName: string; amount: string; outgoingId: string;
  billId?: string; actorId: string; date: Date; notes: string; reference: string;
}) {
  await paymentAccount(tx, input.outgoingId, input.date);
  if (input.billId) {
    const bill = found(await tx.businessTransaction.findUnique({where: {id: input.billId}, include: detail}));
    if (bill.kind !== 'PURCHASE' || bill.supplierId !== input.supplierId || bill.reversesId ||
        bill.reversal || bill.state !== 'POSTED' || input.date < bill.date) {
      conflict('INVALID_BILL', 'Choose a posted purchase bill for this supplier and check the payment date.');
    }
    const paid = bill.payments.reduce((sum, p) => sum + moneyOf(p.amount) * (p.reversesId ? -1n : 1n), 0n);
    if (paid + parseMoney(input.amount) > moneyOf(bill.amount)) conflict('OVERPAYMENT', 'Payment exceeds the bill balance.');
  }
  const payment = await tx.businessTransaction.create({data: {...input, kind: 'SUPPLIER_PAYMENT', postedAt: new Date(), postedBy: input.actorId}});
  await checkAccount(tx, input.outgoingId);
  return payment;
}

async function receive(tx: Tx, id: string, input: {paid: string; accountId?: string}, actorId: string) {
  const bill = found(await tx.businessTransaction.findUnique({where: {id}, include: detail}));
  if (bill.kind !== 'PURCHASE' || bill.state !== 'DRAFT' || !bill.supplierId) {
    return conflict('INVALID_STATE', 'Only a draft purchase bill can be received.');
  }
  const supplier = active(found(await tx.supplier.findUnique({where: {id: bill.supplierId}})));
  for (const item of [...bill.lines].sort((a, b) => a.productId.localeCompare(b.productId))) {
    await moveStock(tx, {productId: item.productId, quantity: item.quantity, date: bill.date, kind: 'PURCHASE', transactionId: id, actorId});
  }
  await tx.businessTransaction.update({where: {id}, data: {state: 'POSTED', postedAt: new Date(), postedBy: actorId}});
  if (input.accountId) await supplierPayment(tx, {supplierId: supplier.id, partyName: bill.partyName, date: bill.date, amount: input.paid,
    outgoingId: input.accountId, billId: id, notes: 'Paid when received', reference: bill.reference, actorId});
}

@Injectable()
export class ErpService {
  constructor(private readonly database: DatabaseService) {}
  private db() { return this.database.requireClient(); }

  async list(q: Listing) {
    const where: Prisma.BusinessTransactionWhereInput = {
      kind: q.kind, date: dateRange(q),
      amount: q.minAmount||q.maxAmount ? {gte:q.minAmount,lte:q.maxAmount} : undefined,
      employeeId: q.employeeId, categoryId: q.categoryId,
      ...(q.productId ? {lines: {some: {productId: q.productId}}} : {}),
      AND: [
        q.partyId ? {OR: [{supplierId: q.partyId}, {customerId: q.partyId}]} : {},
        q.search ? {OR: ['reference','partyName','notes'].map(key => ({[key]: {contains: literalSearch(q.search), mode: 'insensitive'}}))} : {},
      ],
    };
    const db = this.db();
    const [data, total] = await db.$transaction([
      db.businessTransaction.findMany({where, include: detail, orderBy: [{[q.sort]:q.direction}, {number: 'desc'}], ...paginationOffset(q)}),
      db.businessTransaction.count({where}),
    ], {isolationLevel: 'RepeatableRead'});
    return paginated(data.map(withOutstanding), q, total);
  }

  async get(id: string) {
    return single(withOutstanding(found(await this.db().businessTransaction.findUnique({where: {id}, include: detail}))));
  }

  create(input: TransactionInput, actorId: string) {
    return post(this.db(), 'BUSINESS_CREATE', actorId, input, async tx => {
      const base = {date: day(input.date), notes: input.notes, reference: input.reference, actorId};
      const stamp = {postedAt: new Date(), postedBy: actorId};
      const kind = input.kind;
      if (kind === 'PURCHASE') {
        const supplier = active(found(await tx.supplier.findUnique({where: {id: input.supplierId}})));
        const items = [];
        for (const item of [...input.lines].sort((a, b) => a.productId.localeCompare(b.productId))) {
          const product = active(await lockedProduct(tx, item.productId));
          items.push({...item, productName: product.name, total: formatMoney(parseMoney(item.rate) * BigInt(item.quantity))});
        }
        const bill = await tx.businessTransaction.create({data: {...base, kind, supplierId: supplier.id,
          state: 'DRAFT', partyName: supplier.name, ...totals(input.lines, input.discount, input.charges), lines: {create: items}}});
        if (!input.draft) await receive(tx, bill.id, input, actorId);
        return bill.id;
      }
      if (kind === 'PRODUCTION' || kind === 'ADJUSTMENT' || kind === 'DAMAGE') {
        const product = active(await lockedProduct(tx, input.productId));
        const employeeId = kind === 'PRODUCTION' ? input.employeeId : undefined;
        if (employeeId) {
          const employee = active(found(await tx.employee.findUnique({where: {id: employeeId}})));
          if (base.date < employee.joiningDate) conflict('EMPLOYEE_DATE', 'Production date precedes the employee’s joining date.');
        }
        const quantity = kind === 'DAMAGE' ? -input.quantity : input.quantity;
        const record = await tx.businessTransaction.create({data: {...base, ...stamp, kind, employeeId,
          lines: {create: {productId: product.id, productName: product.name, quantity, rate: '0', total: '0'}}}});
        await moveStock(tx, {date: base.date, notes: base.notes, actorId, productId: product.id, kind, quantity, transactionId: record.id});
        return record.id;
      }
      if (kind === 'SUPPLIER_PAYMENT') {
        const supplier = found(await tx.supplier.findUnique({where: {id: input.supplierId}}));
        return (await supplierPayment(tx, {...base, supplierId: supplier.id, partyName: supplier.name, billId: input.billId,
          amount: input.amount, outgoingId: input.accountId})).id;
      }
      if (kind === 'CUSTOMER_OPENING' || kind === 'SUPPLIER_OPENING') {
        const party = 'customerId' in input
          ? {customerId: input.customerId, partyName: found(await tx.customer.findUnique({where: {id: input.customerId}})).name}
          : {supplierId: input.supplierId, partyName: found(await tx.supplier.findUnique({where: {id: input.supplierId}})).name};
        if (await tx.businessTransaction.findFirst({where: {kind, reversesId: null, ...('customerId' in party
          ? {customerId: party.customerId} : {supplierId: party.supplierId})}})) {
          conflict('OPENING_EXISTS', 'An opening balance has already been recorded for this party.');
        }
        return (await tx.businessTransaction.create({data: {...base, ...stamp, kind, ...party, amount: input.amount}})).id;
      }

      await paymentAccount(tx, input.accountId, base.date);
      const incoming = kind === 'CUSTOMER_PAYMENT' || kind === 'CONTRIBUTION';
      const incomingId = kind === 'TRANSFER' ? input.destinationId : incoming ? input.accountId : undefined;
      const outgoingId = incoming ? undefined : input.accountId;
      if (kind === 'TRANSFER') await paymentAccount(tx, input.destinationId, base.date);
      const party = kind === 'CUSTOMER_PAYMENT'
        ? {customerId: input.customerId, partyName: found(await tx.customer.findUnique({where: {id: input.customerId}})).name} : {};
      const categoryId = kind === 'EXPENSE'
        ? active(found(await tx.expenseCategory.findUnique({where: {id: input.categoryId}}))).id : undefined;
      const result = await tx.businessTransaction.create({data: {...base, ...stamp, ...party, kind, amount: input.amount,
        incomingId, outgoingId, categoryId}});
      await checkAccount(tx, outgoingId);
      return result.id;
    }, readTransaction);
  }

  receive(id: string, input: PostingInput, actorId: string) {
    return post(this.db(), 'PURCHASE_RECEIVE:' + id, actorId, input, async tx => {
      if (parseMoney(input.paid) > moneyOf(found(await tx.businessTransaction.findUnique({where: {id}})).amount)) {
        conflict('OVERPAYMENT', 'Payment exceeds the bill balance.');
      }
      await receive(tx, id, input, actorId);
      return id;
    }, readTransaction);
  }

  reverse(id: string, input: ReversalInput, actorId: string) {
    return post(this.db(), 'BUSINESS_REVERSE:' + id, actorId, input, async tx => {
      const original = found(await tx.businessTransaction.findUnique({where: {id}, include: detail}));
      if (original.state === 'CANCELLED' || original.reversesId || original.reversal) {
        conflict('INVALID_STATE', 'This transaction has already been cancelled or reversed.');
      }
      const date = day(input.date);
      if (date < original.date) conflict('REVERSAL_DATE', 'Reversal date cannot precede the transaction.');
      if (original.state === 'DRAFT') {
        await tx.businessTransaction.update({where: {id}, data: {state: 'CANCELLED'}});
        await tx.businessAudit.create({data: {actorId, subjectId: id, action: 'PURCHASE_DRAFT_CANCEL'}});
        return id;
      }
      const paid = original.payments.reduce((sum, p) => sum + moneyOf(p.amount) * (p.reversesId ? -1n : 1n), 0n);
      if (paid !== 0n) conflict('PAYMENTS_EXIST', 'Reverse the purchase bill payments first.');
      if (original.payments.some(payment => payment.date > date)) {
        conflict('REVERSAL_DATE', 'The reversal date cannot precede a bill payment or payment reversal.');
      }
      const {kind, subtotal, discount, charges, amount, customerId, supplierId, employeeId, categoryId, incomingId,
        outgoingId, billId, partyName, reference} = original;
      const result = await tx.businessTransaction.create({data: {
        kind, subtotal, discount, charges, amount, customerId, supplierId, employeeId, categoryId, incomingId,
        outgoingId, billId, partyName, reference, date, notes: input.notes, actorId, reversesId: original.id,
        postedAt: new Date(), postedBy: actorId,
        lines: {create: original.lines.map(l => ({productId: l.productId, productName: l.productName, quantity: -l.quantity, rate: l.rate, total: l.total}))},
      }});
      for (const item of [...original.lines].sort((a, b) => a.productId.localeCompare(b.productId))) {
        await moveStock(tx, {productId: item.productId, quantity: -item.quantity, date,
          kind: 'REVERSAL', transactionId: result.id, actorId, notes: input.notes}, true);
      }
      await checkAccount(tx, incomingId);
      return result.id;
    }, readTransaction);
  }

  async ledger(scope: 'customers'|'suppliers'|'accounts', id: string, q: LedgerQuery) {
    return this.db().$transaction(async tx => {
      const entity = scope === 'accounts' ? await tx.paymentAccount.findUnique({where: {id}})
        : scope === 'customers' ? await tx.customer.findUnique({where: {id}}) : await tx.supplier.findUnique({where: {id}});
      const name = found(entity).name;
      const entries = scope === 'accounts'
        ? Prisma.sql`SELECT * FROM account_entries WHERE account_id = ${id}::uuid`
        : scope === 'customers' ? Prisma.sql`SELECT * FROM party_entries WHERE customer_id = ${id}::uuid`
        : Prisma.sql`SELECT * FROM party_entries WHERE supplier_id = ${id}::uuid`;
      const start = q.from ?? '0001-01-01';
      const end = q.to ?? '9999-12-31';
      const data = await tx.$queryRaw`
        WITH entries AS (${entries}), running AS (
          SELECT *, sum(amount) OVER (ORDER BY date, created_at, kind, id ROWS UNBOUNDED PRECEDING) balance FROM entries
        )
        SELECT id, date::text, kind, reference, notes, amount::text, balance::text FROM running
        WHERE date BETWEEN ${start}::date AND ${end}::date ORDER BY date, created_at, kind, id
        LIMIT ${q.pageSize} OFFSET ${paginationOffset(q).skip}`;
      const [summary] = await tx.$queryRaw<{total: number; balance: string; opening: string}[]>`
        WITH entries AS (${entries})
        SELECT count(*) FILTER (WHERE date BETWEEN ${start}::date AND ${end}::date)::int total,
          coalesce(sum(amount) FILTER (WHERE date <= ${end}::date),0)::text balance,
          coalesce(sum(amount) FILTER (WHERE date < ${start}::date),0)::text opening FROM entries`;
      return {...paginated(data as unknown[], q, summary.total), name, balance: summary.balance, opening: summary.opening};
    }, {isolationLevel: 'RepeatableRead'});
  }
}
