import { variantFilter } from '../masters/master.schemas.js';
import { z } from 'zod';
import { parseMoney } from '../common/utils/money.js';
import { paginationSchema } from '../common/pagination/pagination.js';
import { amounts, date, id, lines, money, positive, quantity, text } from '../erp/erp.schemas.js';
import { totals } from '../erp/posting.js';

const notes = text(500).default('');
export const priceSchema = z.strictObject({customerId: id, productId: id, rate: positive, expectedRevision: z.number().int().min(0).max(2147483646)});
export const stockSchema = z.strictObject({requestId: id, productId: id, quantity, date, notes});
export const invoiceSchema = z.strictObject({
  requestId: id, customerId: id, date, notes, lines, ...amounts, received: money.default('0.00'),
  accountId: id.optional(), draft: z.boolean().default(false),
}).superRefine((input, ctx) => {
  try {
    const summary = totals(input.lines.map(line => BigInt(line.quantity) * parseMoney(line.rate)), input.discount, input.charges);
    const paid = parseMoney(input.received);
    if (paid > parseMoney(summary.amount) || Boolean(input.accountId) !== (paid > 0n) || (input.draft && paid > 0n)) {
      ctx.addIssue({code: 'custom', path: ['received'], message: 'Check payment amount and account. Drafts cannot accept payments.'});
    }
  } catch {
    ctx.addIssue({code: 'custom', path: ['discount'], message: 'Check discount, charges and the supported total.'});
  }
});
export const receiptSchema = z.strictObject({requestId: id, invoiceId: id, date, amount: positive, accountId: id, notes, reference: text(100).default('')});
export const stockListSchema = paginationSchema.extend({
  search:text(100).default(''), status:z.enum(['all','active','inactive']).default('all'), variant: variantFilter,
  direction:z.enum(['asc','desc']).default('asc'),
});
export type StockQuery = z.output<typeof stockListSchema>;
const salesListSchema = paginationSchema.extend({
  customerId: id.optional(), from: date.optional(), to: date.optional(),
  sort: z.enum(['date','number','amount']).default('date'), direction: z.enum(['asc','desc']).default('desc'),
  search: text(100).default(''),
});
const ordered = (q: {from?: string; to?: string}) => !q.from || !q.to || q.from <= q.to;
export const invoiceListSchema = salesListSchema.extend({
  // OPEN is every invoice that can still take a payment.
  status: z.enum(['DRAFT','CANCELLED','REVERSED','REVERSAL','OPEN','UNPAID','PARTIALLY_PAID','PAID']).optional(),
}).refine(ordered);
export const receiptListSchema = salesListSchema.extend({
  invoiceId: id.optional(), status: z.enum(['ACTIVE','REVERSED']).optional(),
}).refine(ordered);
export const priceListSchema = paginationSchema.extend({search: text(100).default('')});
export const movementListSchema = paginationSchema.extend({from: date.optional(), to: date.optional()}).refine(ordered);
export type PriceInput = z.output<typeof priceSchema>;
export type StockInput = z.output<typeof stockSchema>;
export type InvoiceInput = z.output<typeof invoiceSchema>;
export type ReceiptInput = z.output<typeof receiptSchema>;
export type InvoiceQuery = z.output<typeof invoiceListSchema>;
export type ReceiptQuery = z.output<typeof receiptListSchema>;
export type PriceQuery = z.output<typeof priceListSchema>;
export type MovementQuery = z.output<typeof movementListSchema>;
