import { Injectable } from '@nestjs/common';
import { DatabaseService } from '../database/database.service.js';
import { single } from '../common/pagination/pagination.js';
import { formatMoney, parseMoney } from '../common/utils/money.js';
import type { PurchaseReturnInput, ReturnQuoteInput, SaleReturnInput } from './erp.schemas.js';
import { checkAccount, conflict, day, found, issuedAs, moveStock, paymentAccount, post, type Tx } from './posting.js';
import { valueReturn, type ReturnableLine } from './return-math.js';
import { allocate, billSettled, loadTransaction, moneyOf, readTransaction, refund, returnedOf, standingReturns } from './settlement.js';

type ReturnLine = {quantity: number; discount: {toFixed(places: number): string}; charges: {toFixed(places: number): string}};
const returnable = (line: {id: string; productId: string; quantity: number; rate: {toFixed(places: number): string}; total: {toFixed(places: number): string}; returnLines: ReturnLine[]}): ReturnableLine => {
  const sum = (key: 'discount' | 'charges') => formatMoney(line.returnLines.reduce((all, row) => all + parseMoney(row[key].toFixed(2)), 0n));
  return {id: line.id, productId: line.productId, quantity: line.quantity, rate: line.rate.toFixed(2), total: line.total.toFixed(2),
    returned: returnedOf(line), returnedDiscount: sum('discount'), returnedCharges: sum('charges')};
};
type Original = {discount: {toFixed(places: number): string}; charges: {toFixed(places: number): string}; lines: Parameters<typeof returnable>[0][]};

/// Prices the return, then splits its value: first off what the document still
/// has outstanding, and only the rest is credit that can be kept or refunded.
function quote(document: Original, outstanding: bigint, lines: ReturnQuoteInput['lines']) {
  try {
    const value = valueReturn({discount: document.discount.toFixed(2), charges: document.charges.toFixed(2), lines: document.lines.map(returnable)}, lines);
    const amount = parseMoney(value.amount), applied = amount < outstanding ? amount : outstanding;
    return {...value, appliedToBalance: formatMoney(applied), excess: formatMoney(amount - applied)};
  } catch (error) {
    if (!(error instanceof RangeError)) throw error;
    if (error.message === 'EXCESS_QUANTITY') conflict('RETURN_EXCEEDS', 'This is more than is left to return on a line.');
    if (error.message === 'UNKNOWN_LINE') conflict('INVALID_RETURN', 'Choose lines of this document.');
    throw error;
  }
}
async function loadSale(tx: Pick<Tx, 'saleInvoice'>, id: string) {
  const sale = found(await tx.saleInvoice.findUnique({where: {id}, include: {customer: true, reversal: {select: {id: true}}, lines: {include: {returnLines: standingReturns}}}}));
  if (sale.state !== 'POSTED' || sale.reversesId || sale.reversal) conflict('INVALID_STATE', 'Only issued invoices that have not been reversed can take a return.');
  return {sale, outstanding: moneyOf(sale.total) - moneyOf(sale.received) - moneyOf(sale.credited)};
}
async function loadBill(tx: Pick<Tx, 'businessTransaction'>, id: string) {
  const bill = await loadTransaction(tx, id);
  if (bill.kind !== 'PURCHASE' || bill.state !== 'POSTED' || bill.reversesId || bill.reversal) {
    conflict('INVALID_STATE', 'Only received purchase bills that have not been reversed can take a return.');
  }
  return {bill, outstanding: moneyOf(bill.amount) - billSettled(bill)};
}
const byProduct = <T extends {productId: string}>(rows: T[]) => [...rows].sort((a, b) => a.productId.localeCompare(b.productId));

@Injectable()
export class ReturnsService {
  constructor(private readonly database: DatabaseService) {}
  private db() { return this.database.requireClient(); }

  async quoteSale(id: string, input: ReturnQuoteInput) {
    const {sale, outstanding} = await loadSale(this.db(), id);
    return single(quote(sale, outstanding, input.lines));
  }
  async quotePurchase(id: string, input: ReturnQuoteInput) {
    const {bill, outstanding} = await loadBill(this.db(), id);
    return single(quote(bill, outstanding, input.lines));
  }

  /// Takes goods back from a customer. The original cost leaves cost of goods
  /// sold again; units that came back damaged become an inventory loss instead
  /// of stock.
  sale(id: string, input: SaleReturnInput, actorId: string) {
    return post(this.db(), 'SALE_RETURN:' + id, actorId, 'sales.write', input, async tx => {
      const {sale, outstanding} = await loadSale(tx, id);
      const date = day(input.date);
      if (date < sale.date) conflict('RETURN_DATE', 'The return date cannot precede the invoice.');
      const original = new Map(sale.lines.map(line => [line.id, line]));
      if (input.lines.some(line => original.get(line.lineId)?.cansPerBundle)) {
        conflict('LEGACY_LINE', 'This invoice counts bundles from before the change to single units. Reverse it whole and issue a new one.');
      }
      const value = quote(sale, outstanding, input.lines);
      const damaged = new Map(input.lines.map(line => [line.lineId, line.damagedQuantity]));
      const lines = byProduct(value.lines.map(item => {
        const line = original.get(item.lineId)!;
        return {productId: line.productId, productName: line.productName, quantity: item.quantity, rate: line.rate, total: item.total, unitCost: line.unitCost,
          saleLineId: line.id, discount: item.discount, charges: item.charges, damagedQuantity: damaged.get(line.id)!};
      }));
      const stamp = {date, notes: input.notes, reference: input.reference, actorId, issuedAs: await issuedAs(tx, sale.customer)};
      const record = await tx.businessTransaction.create({data: {...stamp, kind: 'SALE_RETURN', customerId: sale.customerId, partyName: sale.customerName, invoiceId: id,
        subtotal: value.subtotal, discount: value.discount, charges: value.charges, amount: value.amount, postedAt: new Date(), postedBy: actorId, lines: {create: lines}}});
      for (const line of lines) {
        const movement = {productId: line.productId, date, actorId, notes: input.notes, transactionId: record.id};
        await moveStock(tx, {...movement, kind: 'SALE_RETURN', quantity: line.quantity}, true);
        if (line.damagedQuantity) await moveStock(tx, {...movement, kind: 'DAMAGE', quantity: -line.damagedQuantity}, true);
      }
      await this.settle(tx, record.id, value, {invoiceId: id}, input, stamp, 'customers');
      return record.id;
    }, readTransaction);
  }

  /// Sends goods back to a supplier, at the price they were billed at.
  purchase(id: string, input: PurchaseReturnInput, actorId: string) {
    return post(this.db(), 'PURCHASE_RETURN:' + id, actorId, 'erp.write', input, async tx => {
      const {bill, outstanding} = await loadBill(tx, id);
      const date = day(input.date);
      if (date < bill.date) conflict('RETURN_DATE', 'The return date cannot precede the purchase bill.');
      const value = quote(bill, outstanding, input.lines);
      const original = new Map(bill.lines.map(line => [line.id, line]));
      const lines = byProduct(value.lines.map(item => {
        const line = original.get(item.lineId)!;
        return {productId: line.productId, productName: line.productName, quantity: -item.quantity, rate: line.rate, total: item.total,
          purchaseLineId: line.id, discount: item.discount, charges: item.charges};
      }));
      const stamp = {date, notes: input.notes, reference: input.reference, actorId, issuedAs: await issuedAs(tx, await tx.supplier.findUnique({where: {id: bill.supplierId!}}))};
      const record = await tx.businessTransaction.create({data: {...stamp, kind: 'PURCHASE_RETURN', supplierId: bill.supplierId, partyName: bill.partyName, sourceId: id,
        subtotal: value.subtotal, discount: value.discount, charges: value.charges, amount: value.amount, postedAt: new Date(), postedBy: actorId, lines: {create: lines}}});
      for (const line of lines) {
        await moveStock(tx, {productId: line.productId, date, actorId, notes: input.notes, transactionId: record.id, kind: 'PURCHASE_RETURN', quantity: line.quantity}, true);
      }
      await this.settle(tx, record.id, value, {documentId: id}, input, stamp, 'suppliers');
      return record.id;
    }, readTransaction);
  }

  private async settle(tx: Tx, sourceId: string, value: ReturnType<typeof quote>, target: {invoiceId: string} | {documentId: string},
    input: {refund: string; accountId?: string}, stamp: {date: Date; notes: string; reference: string; actorId: string; issuedAs: Awaited<ReturnType<typeof issuedAs>>}, scope: 'customers' | 'suppliers') {
    if (parseMoney(value.appliedToBalance) > 0n) await allocate(tx, sourceId, [{...target, amount: value.appliedToBalance}], stamp.date, stamp.actorId);
    if (!input.accountId) return;
    if (parseMoney(input.refund) > parseMoney(value.excess)) {
      conflict('REFUND_EXCEEDS_CREDIT', 'Only the part of a return that is more than the outstanding balance can be refunded.');
    }
    await paymentAccount(tx, input.accountId, stamp.date);
    await refund(tx, {...stamp, sourceId, amount: input.refund, accountId: input.accountId}, scope);
    if (scope === 'customers') await checkAccount(tx, input.accountId);
  }
}
