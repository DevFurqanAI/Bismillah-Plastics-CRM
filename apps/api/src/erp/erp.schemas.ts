import { z } from 'zod';
import { businessDateAt, parseBusinessDate } from '../common/utils/business-date.js';
import { formatMoney, parseMoney } from '../common/utils/money.js';
import { paginationSchema } from '../common/pagination/pagination.js';
import { totals } from './posting.js';

export const id = z.uuid();
export const text = (max: number) => z.string().trim().max(max).refine(v => !/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f]/u.test(v));
export const money = z.string().regex(/^(?:0|[1-9][0-9]{0,11})(?:\.[0-9]{1,2})?$/)
  .transform(s => formatMoney(parseMoney(s)));
export const positive = money.refine(s => parseMoney(s) > 0n);
export const date = z.string().refine(s => {
  try { return parseBusinessDate(s) <= businessDateAt(new Date()); } catch { return false; }
}, 'Enter a valid Pakistan business date on or before today.');
export const quantity = z.number().int().min(1).max(1000000);
const revision = z.number().int().min(1).max(2147483646);
export const seed = {requestId: id, date, notes: text(500).default(''), reference: text(100).default('')};
export const paymentSelection = {accountId: id.optional(), paid: money.default('0.00')};
export const lines = z.array(z.strictObject({productId: id, quantity, rate: positive})).min(1).max(100)
  .refine(items => new Set(items.map(i => i.productId)).size === items.length, 'Use each product once.');
export const amounts = {discount: money.default('0.00'), charges: money.default('0.00')};
const payment = {...seed, amount: positive, accountId: id};
export const purchaseSchema = z.strictObject({
  kind: z.literal('PURCHASE'), ...seed, ...amounts, ...paymentSelection, supplierId: id, lines, draft: z.boolean().default(false),
}).superRefine((input, ctx) => {
  try {
    const calculated = totals(input.lines, input.discount, input.charges);
    const paid = parseMoney(input.paid);
    if (paid > parseMoney(calculated.amount) || Boolean(input.accountId) !== (paid > 0n) || (input.draft && paid > 0n)) {
      ctx.addIssue({code: 'custom', path: ['paid'], message: 'Check payment amount and account. Drafts cannot accept payments.'});
    }
  } catch {
    ctx.addIssue({code: 'custom', path: ['discount'], message: 'Check discount, charges and the supported total.'});
  }
});

export const transactionSchema = z.discriminatedUnion('kind', [
  purchaseSchema,
  z.strictObject({kind: z.literal('CUSTOMER_PAYMENT'), ...payment, customerId: id}),
  z.strictObject({kind: z.literal('SUPPLIER_PAYMENT'), ...payment, supplierId: id, billId: id.optional()}),
  z.strictObject({kind: z.literal('CUSTOMER_OPENING'), ...seed, customerId: id, amount: positive}),
  z.strictObject({kind: z.literal('SUPPLIER_OPENING'), ...seed, supplierId: id, amount: positive}),
  z.strictObject({kind: z.literal('PRODUCTION'), ...seed, productId: id, quantity, employeeId: id.optional()}),
  z.strictObject({kind: z.literal('ADJUSTMENT'), ...seed, notes: text(500).min(1), productId: id,
    quantity: z.number().int().min(-1000000).max(1000000).refine(v => v !== 0)}),
  z.strictObject({kind: z.literal('DAMAGE'), ...seed, notes: text(500).min(1), productId: id, quantity}),
  z.strictObject({kind: z.literal('EXPENSE'), ...payment, categoryId: id, notes: text(500).min(1)}),
  z.strictObject({kind: z.literal('CONTRIBUTION'), ...payment}),
  z.strictObject({kind: z.literal('WITHDRAWAL'), ...payment}),
  z.strictObject({kind: z.literal('TRANSFER'), ...payment, destinationId: id})
    .refine(v => v.accountId !== v.destinationId, {path: ['destinationId'], message: 'Choose a different destination.'}),
]);
export const postingSchema = z.strictObject({requestId: id, ...paymentSelection}).refine(v => Boolean(v.accountId) === (parseMoney(v.paid) > 0n));
export const reversalSchema = z.strictObject({requestId: id, date, notes: text(500).min(1)});
export const transactionKind = z.enum(['PURCHASE','SUPPLIER_PAYMENT','CUSTOMER_PAYMENT','SUPPLIER_OPENING','CUSTOMER_OPENING',
  'PRODUCTION','ADJUSTMENT','DAMAGE','EXPENSE','CONTRIBUTION','WITHDRAWAL','TRANSFER']);
export const rangeSchema = z.strictObject({from: date.optional(), to: date.optional()})
  .refine(v => !v.from || !v.to || v.from <= v.to, 'End date must be on or after the start date.');
export const listingSchema = paginationSchema.extend({
  sort: z.enum(['date','number','amount']).default('date'), direction: z.enum(['asc','desc']).default('desc'),
  minAmount: money.optional(), maxAmount: money.optional(),
  kind: transactionKind.optional(), partyId: id.optional(), employeeId: id.optional(), productId: id.optional(),
  categoryId: id.optional(), from: date.optional(), to: date.optional(), search: text(100).default(''),
}).refine(v => !v.from || !v.to || v.from <= v.to, 'Check date range.');
export const ledgerSchema = paginationSchema.extend({from: date.optional(), to: date.optional()})
  .refine(v => !v.from || !v.to || v.from <= v.to, 'Check date range.');
export const masterQuery = paginationSchema.extend({search: text(100).default(''), status: z.enum(['active','inactive','all']).default('all')});
export const accountFields = {
  name: text(120).min(1), details: text(300).default(''), isActive: z.boolean().default(true),
};
export const accountSchema = z.strictObject({...accountFields, requestId: id, kind: z.enum(['CASH','BANK']), openingDate: date, openingBalance: money});
export const accountUpdate = z.strictObject({...accountFields, revision});
export const employeeSchema = z.strictObject({
  name: text(160).min(1), phone: text(40).default(''), address: text(300).default(''), joiningDate: date,
  designation: text(120).default(''), employmentType: text(80).default(''), notes: text(500).default(''), isActive: z.boolean().default(true),
});
export const employeeUpdate = employeeSchema.extend({revision});
export const categorySchema = z.strictObject({name: text(120).min(1), isActive: z.boolean().default(true)});
export const categoryUpdate = categorySchema.extend({revision});
export type TransactionInput = z.output<typeof transactionSchema>;
export type PostingInput = z.output<typeof postingSchema>;
export type ReversalInput = z.output<typeof reversalSchema>;
export type Listing = z.output<typeof listingSchema>;
export type LedgerQuery = z.output<typeof ledgerSchema>;
export type MasterQuery = z.output<typeof masterQuery>;
