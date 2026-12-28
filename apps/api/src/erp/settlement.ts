import { Prisma } from '../generated/prisma/client.js';
import { formatMoney, parseMoney } from '../common/utils/money.js';
import { formatQuantity } from '../common/utils/quantity.js';
import { quantityOf } from './materials.js';
import { conflict, documentStatus, found, type Tx } from './posting.js';

/// How money received, paid or credited is matched to the documents it settles.
///
/// Three facts are kept apart. A ledger entry changes what a party owes. An
/// account entry moves money. An allocation does neither: it records which
/// document a payment or credit was meant for, so that
///
///   party balance = open documents - credits not yet allocated or refunded
///
/// holds at the close of every day, and money is only ever counted once.

export const moneyOf = (amount: Prisma.Decimal) => parseMoney(amount.toFixed(2));
export type Scope = 'customers' | 'suppliers';
const isCredit = (row: {kind: string; billId: string | null}) =>
  ['CUSTOMER_PAYMENT', 'CUSTOMER_OPENING_CREDIT', 'SALE_RETURN', 'SUPPLIER_OPENING_ADVANCE', 'PURCHASE_RETURN'].includes(row.kind)
  || (row.kind === 'SUPPLIER_PAYMENT' && !row.billId);
const isOpening = (kind: string) => kind === 'CUSTOMER_OPENING' || kind === 'SUPPLIER_OPENING';

const allocationDetail = {orderBy: [{createdAt: 'asc' as const}, {id: 'asc' as const}], include: {
  source: {select: {id: true, number: true, kind: true}}, invoice: {select: {id: true, number: true}}, document: {select: {id: true, number: true, kind: true}},
}};
type AllocationRow = Prisma.PaymentAllocationGetPayload<typeof allocationDetail>;
const active = (row: {releasedOn: Date | null}) => !row.releasedOn;
const activeTotal = (rows: {amount: Prisma.Decimal; releasedOn: Date | null}[]) => rows.filter(active).reduce((sum, row) => sum + moneyOf(row.amount), 0n);
export const viewAllocation = ({id, amount, date, releasedOn, releaseReason, source, invoice, document}: AllocationRow) =>
  ({id, amount, date, releasedOn, releaseReason, source, target: invoice ? {...invoice, kind: 'INVOICE' as const} : document!});

/// A return or refund that still stands: neither a reversal nor reversed.
type Child = {id: string; number: number; kind: string; amount: Prisma.Decimal; date: Date; reversesId: string | null; reversal: {id: string} | null};
export const childDetail = {orderBy: [{date: 'asc' as const}, {number: 'asc' as const}],
  select: {id: true, number: true, kind: true, amount: true, date: true, reversesId: true, reversal: {select: {id: true}}}};
const standing = (row: {reversesId: string | null; reversal: unknown}) => !row.reversesId && !row.reversal;
/// The originals only, each marked with whether it still stands.
export const viewChildren = (rows: Child[]) => rows.filter(row => !row.reversesId)
  .map(({id, number, amount, date, reversal}) => ({id, number, amount, date, reversed: reversal !== null}));
export const standingReturns = {where: {transaction: {reversesId: null, reversal: null}}, select: {quantity: true, total: true, discount: true, charges: true}};
export const returnedOf = (line: {returnLines: {quantity: number}[]}) => line.returnLines.reduce((sum, row) => sum + Math.abs(row.quantity), 0);
const returnedMaterial = (line: {returnLines: {quantity: Prisma.Decimal}[]}) => line.returnLines.reduce((sum, row) => sum - quantityOf(row.quantity), 0n);
export function returnStatus(lines: {quantity: number; returned: number}[]) {
  return lines.every(line => line.returned === 0) ? 'NONE' as const : lines.every(line => line.returned >= line.quantity) ? 'FULL' as const : 'PARTIAL' as const;
}

export const transactionDetail = {
  lines: {orderBy: {productName: 'asc' as const}, include: {returnLines: standingReturns,
    costCorrections: {orderBy: {number: 'asc' as const}, select: {id: true, previousCost: true, correctedCost: true, reason: true, date: true, actorId: true, createdAt: true}}}},
  supplies: {orderBy: {position: 'asc' as const}, include: {category: {select: {name: true}}, returnLines: standingReturns}},
  category: {select: {name: true}}, employee: {select: {name: true}},
  incoming: {select: {name: true}}, outgoing: {select: {name: true}},
  payments: {where: {state: 'POSTED' as const}, select: {id: true, number: true, amount: true, reversesId: true, date: true}},
  reversal: {select: {id: true, number: true}},
  source: {select: {id: true, number: true, kind: true}}, invoice: {select: {id: true, number: true}},
  derived: childDetail, allocations: allocationDetail, settlements: allocationDetail,
} satisfies Prisma.BusinessTransactionInclude;
export type TransactionRow = Prisma.BusinessTransactionGetPayload<{include: typeof transactionDetail}>;

const paidDirectly = (row: Pick<TransactionRow, 'payments'>) => row.payments.reduce((sum, p) => sum + moneyOf(p.amount) * (p.reversesId ? -1n : 1n), 0n);
export const billSettled = (row: Pick<TransactionRow, 'payments' | 'settlements'>) => paidDirectly(row) + activeTotal(row.settlements);
const refunded = (row: Pick<TransactionRow, 'derived'>) => row.derived.filter(child => child.kind.endsWith('_REFUND') && standing(child)).reduce((sum, child) => sum + moneyOf(child.amount), 0n);
/// What is left of a payment or credit to allocate or refund.
export const availableOf = (row: TransactionRow) => row.state === 'POSTED' && standing(row) && isCredit(row)
  ? moneyOf(row.amount) - activeTotal(row.allocations) - refunded(row) : 0n;

export function viewTransaction({derived, ...row}: TransactionRow) {
  const live = row.state === 'POSTED' && standing(row);
  const lines = row.lines.map(({returnLines, ...line}) => ({...line, returned: returnedOf({returnLines})}));
  const supplies = row.supplies.map(({returnLines, ...line}) => ({...line, returned: formatQuantity(returnedMaterial({returnLines}))}));
  // Services cannot be sent back. Goods of either sort are compared like with like.
  const goods = [...lines, ...row.supplies.filter(line => line.materialId).map(line => ({quantity: Number(quantityOf(line.quantity)), returned: Number(returnedMaterial(line))}))];
  const refunds = viewChildren(derived.filter(child => child.kind.endsWith('_REFUND')));
  const returns = viewChildren(derived.filter(child => child.kind === 'PURCHASE_RETURN'));
  const common = {...row, lines, supplies, refunds, returns, allocations: row.allocations.map(viewAllocation), settlements: row.settlements.map(viewAllocation),
    available: isCredit(row) ? formatMoney(availableOf({...row, derived})) : null,
    returnStatus: row.kind === 'PURCHASE' && live ? returnStatus(goods) : null,
    acceptsReturn: row.kind === 'PURCHASE' && live && goods.some(line => line.returned < line.quantity)};
  if (row.kind !== 'PURCHASE') {
    const {effectiveStatus, reversible} = documentStatus(row, 1n, 0n);
    const settled = activeTotal(row.settlements);
    return {...common, outstanding: isOpening(row.kind) ? formatMoney(live ? moneyOf(row.amount) - settled : 0n) : null,
      status: null, acceptsPayment: false, reversible: reversible && settled === 0n && !refunds.some(child => !child.reversed),
      effectiveStatus: effectiveStatus === 'UNPAID' ? 'POSTED' as const : effectiveStatus};
  }
  const current = documentStatus(row, moneyOf(row.amount), billSettled(row));
  // `status` predates `effectiveStatus` and describes payment only, so it is
  // null for anything that is not an open or settled bill.
  const status = (['PAID','PARTIALLY_PAID','UNPAID'] as const).find(value => value === current.effectiveStatus) ?? null;
  return {...common, ...current, reversible: current.reversible && !returns.some(child => !child.reversed), status};
}
export const loadTransaction = async (tx: Pick<Tx, 'businessTransaction'>, id: string) =>
  found(await tx.businessTransaction.findUnique({where: {id}, include: transactionDetail}));
export const readTransaction = async (tx: Tx, id: string) => viewTransaction(await loadTransaction(tx, id));

export type AllocationItem = {invoiceId?: string; documentId?: string; amount: string};
/// Assigns part of a payment or credit to documents of the same party. Runs
/// under the posting lock, so the amounts read here cannot change before commit.
export async function allocate(tx: Tx, sourceId: string, items: AllocationItem[], date: Date, actorId: string) {
  const source = await loadTransaction(tx, sourceId);
  if (!isCredit(source) || source.state !== 'POSTED' || !standing(source)) {
    conflict('INVALID_ALLOCATION', 'Choose a payment or credit that has not been reversed and is not already tied to a bill.');
  }
  if (items.reduce((sum, item) => sum + parseMoney(item.amount), 0n) > availableOf(source)) {
    conflict('ALLOCATION_EXCEEDS_CREDIT', 'This is more than the payment or credit has left.');
  }
  for (const {invoiceId, documentId, amount} of items) {
    const target = invoiceId ? await tx.saleInvoice.findUnique({where: {id: invoiceId}, include: {reversal: {select: {id: true}}}})
      : await tx.businessTransaction.findUnique({where: {id: documentId}, include: transactionDetail});
    const document = found(target);
    const eligible = 'kind' in document
      ? (document.kind === 'PURCHASE' || document.kind === 'SUPPLIER_OPENING') && document.supplierId !== null && document.supplierId === source.supplierId
        || document.kind === 'CUSTOMER_OPENING' && document.customerId !== null && document.customerId === source.customerId
      : document.customerId === source.customerId;
    if (!eligible || document.state !== 'POSTED' || !standing(document) || date < document.date || date < source.date) {
      conflict('INVALID_ALLOCATION', 'Choose posted documents of the same customer or supplier that have not been reversed.');
    }
    const outstanding = 'kind' in document ? moneyOf(document.amount) - billSettled(document)
      : moneyOf(document.total) - moneyOf(document.received) - moneyOf(document.credited);
    if (parseMoney(amount) > outstanding) conflict('OVERPAYMENT', 'This is more than the document has outstanding.');
    await tx.paymentAllocation.create({data: {sourceId, invoiceId, documentId, amount, date, actorId}});
    if (invoiceId) await tx.saleInvoice.update({where: {id: invoiceId}, data: {credited: {increment: amount}}});
  }
}

/// Undoes allocations without deleting them. The documents become owed again
/// and the money becomes available again.
export async function release(tx: Tx, where: Prisma.PaymentAllocationWhereInput, date: Date, actorId: string, releaseReason: string) {
  const rows = await tx.paymentAllocation.findMany({where: {...where, releasedOn: null}});
  if (rows.some(row => row.date > date)) conflict('REVERSAL_DATE', 'The date cannot precede an allocation of this payment or credit.');
  for (const row of rows) {
    await tx.paymentAllocation.update({where: {id: row.id}, data: {releasedOn: date, releasedAt: new Date(), releasedBy: actorId, releaseReason}});
    if (row.invoiceId) await tx.saleInvoice.update({where: {id: row.invoiceId}, data: {credited: {decrement: row.amount}}});
  }
  return rows;
}

/// Pays part of an unallocated credit back out, or collects a supplier's.
export async function refund(tx: Tx, input: {sourceId: string; amount: string; accountId: string; date: Date; notes: string; reference: string; actorId: string; issuedAs: Prisma.InputJsonObject},
  scope: Scope) {
  const {accountId, ...data} = input;
  const source = await loadTransaction(tx, input.sourceId);
  const party = scope === 'customers' ? source.customerId : source.supplierId;
  if (!party || !isCredit(source) || source.state !== 'POSTED' || !standing(source) || input.date < source.date) {
    conflict('INVALID_REFUND', 'Choose a payment or credit that has not been reversed, on or after its date.');
  }
  // While it settled a document it was not there to refund, whatever is true now.
  const freed = await tx.paymentAllocation.aggregate({where: {sourceId: source.id}, _max: {releasedOn: true}});
  if (freed._max.releasedOn && input.date < freed._max.releasedOn) {
    conflict('INVALID_REFUND', 'An allocation was removed from this credit later than that date. Date the refund on or after the removal.');
  }
  if (parseMoney(input.amount) > availableOf(source)) conflict('REFUND_EXCEEDS_CREDIT', 'The refund is more than the unallocated credit.');
  return tx.businessTransaction.create({data: {...data, partyName: source.partyName, postedAt: new Date(), postedBy: input.actorId,
    ...(scope === 'customers' ? {kind: 'CUSTOMER_REFUND' as const, customerId: party, outgoingId: accountId}
      : {kind: 'SUPPLIER_REFUND' as const, supplierId: party, incomingId: accountId})}});
}

/// Rows (scope, party_id, kind, id, number, date, amount, remaining) for every
/// document standing at the close of `end`, and for every credit. Reports and
/// the allocation screens share these, so they cannot disagree.
export const documentsAt = (end: string) => Prisma.sql`
  SELECT 'customers' scope, i.customer_id party_id, 'INVOICE' kind, i.id, i.number, i.date, i.total amount, i.total
      - coalesce((SELECT sum(p.amount) FROM sale_receipts p WHERE p.invoice_id = i.id AND p.date <= ${end}::date AND (p.reversed_on IS NULL OR p.reversed_on > ${end}::date)),0)
      - coalesce((SELECT sum(a.amount) FROM payment_allocations a WHERE a.invoice_id = i.id AND a.date <= ${end}::date AND (a.released_on IS NULL OR a.released_on > ${end}::date)),0) remaining
    FROM sale_invoices i WHERE i.state = 'POSTED' AND i.reverses_id IS NULL AND i.date <= ${end}::date
      AND NOT EXISTS (SELECT 1 FROM sale_invoices r WHERE r.reverses_id = i.id AND r.date <= ${end}::date)
  UNION ALL
  SELECT CASE WHEN b.kind = 'CUSTOMER_OPENING' THEN 'customers' ELSE 'suppliers' END, coalesce(b.supplier_id, b.customer_id), b.kind::text, b.id, b.number, b.date, b.amount, b.amount
      - coalesce((SELECT sum(p.amount * CASE WHEN p.reverses_id IS NULL THEN 1 ELSE -1 END) FROM business_transactions p WHERE p.bill_id = b.id AND p.date <= ${end}::date),0)
      - coalesce((SELECT sum(a.amount) FROM payment_allocations a WHERE a.document_id = b.id AND a.date <= ${end}::date AND (a.released_on IS NULL OR a.released_on > ${end}::date)),0)
    FROM business_transactions b WHERE b.kind IN ('PURCHASE','SUPPLIER_OPENING','CUSTOMER_OPENING') AND b.state = 'POSTED' AND b.reverses_id IS NULL AND b.date <= ${end}::date
      AND NOT EXISTS (SELECT 1 FROM business_transactions r WHERE r.reverses_id = b.id AND r.date <= ${end}::date)`;
export const creditsAt = (end: string) => Prisma.sql`
  SELECT CASE WHEN c.customer_id IS NOT NULL THEN 'customers' ELSE 'suppliers' END scope, coalesce(c.customer_id, c.supplier_id) party_id, c.kind::text kind, c.id, c.number, c.date, c.amount, c.amount
      - coalesce((SELECT sum(a.amount) FROM payment_allocations a WHERE a.source_id = c.id AND a.date <= ${end}::date AND (a.released_on IS NULL OR a.released_on > ${end}::date)),0)
      - coalesce((SELECT sum(f.amount * CASE WHEN f.reverses_id IS NULL THEN 1 ELSE -1 END) FROM business_transactions f WHERE f.source_id = c.id
          AND f.kind IN ('CUSTOMER_REFUND','SUPPLIER_REFUND') AND f.date <= ${end}::date),0) remaining
    FROM business_transactions c WHERE c.state = 'POSTED' AND c.reverses_id IS NULL AND c.date <= ${end}::date
      AND (c.kind IN ('CUSTOMER_PAYMENT','CUSTOMER_OPENING_CREDIT','SALE_RETURN','SUPPLIER_OPENING_ADVANCE','PURCHASE_RETURN') OR (c.kind = 'SUPPLIER_PAYMENT' AND c.bill_id IS NULL))
      AND NOT EXISTS (SELECT 1 FROM business_transactions r WHERE r.reverses_id = c.id AND r.date <= ${end}::date)`;
