import { z } from 'zod';
import { businessDateAt, parseBusinessDate } from '../common/utils/business-date.js';
import { formatMoney, parseMoney } from '../common/utils/money.js';
import { paginationSchema } from '../common/pagination/pagination.js';
import { parseQuantity, formatQuantity } from '../common/utils/quantity.js';
import { totals } from './posting.js';
import { lineTotal } from './materials.js';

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
/// A material quantity in the material's own unit, up to three decimals.
export const exactQuantity = z.string().regex(/^(?:0|[1-9][0-9]{0,8})(?:\.[0-9]{1,3})?$/).transform(s => formatQuantity(parseQuantity(s)));
export const materialQuantity = exactQuantity.refine(s => parseQuantity(s) > 0n);
const signedQuantity = z.string().regex(/^-?(?:0|[1-9][0-9]{0,8})(?:\.[0-9]{1,3})?$/).transform(s => formatQuantity(parseQuantity(s))).refine(s => parseQuantity(s) !== 0n);
const purchaseLine = z.union([
  z.strictObject({materialId: id, quantity: materialQuantity, rate: positive}),
  z.strictObject({categoryId: id, description: text(160).min(1), amount: positive}),
  // Refused when posted. See purchaseLines in materials.ts.
  z.strictObject({productId: id, quantity, rate: positive}).meta({deprecated: true, description: 'Finished products can no longer be purchased: answered with 409 LEGACY_PURCHASE.'}),
]);
export type PurchaseLine = z.output<typeof purchaseLine>;
const once = (ids: (string | undefined)[]) => { const given = ids.filter(value => value !== undefined); return new Set(given).size === given.length; };
const billLines = z.array(purchaseLine).min(1).max(100)
  .refine(rows => once(rows.map(row => 'materialId' in row ? row.materialId : 'productId' in row ? row.productId : undefined)), 'Use each material once.');
export const amounts = {discount: money.default('0.00'), charges: money.default('0.00')};
const payment = {...seed, amount: positive, accountId: id};
export const purchaseSchema = z.strictObject({
  kind: z.literal('PURCHASE'), ...seed, ...amounts, ...paymentSelection, supplierId: id, lines: billLines, draft: z.boolean().default(false),
}).superRefine((input, ctx) => {
  try {
    const calculated = totals(input.lines.map(lineTotal), input.discount, input.charges);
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
  z.strictObject({kind: z.literal('CUSTOMER_OPENING_CREDIT'), ...seed, customerId: id, amount: positive}),
  z.strictObject({kind: z.literal('SUPPLIER_OPENING_ADVANCE'), ...seed, supplierId: id, amount: positive}),
  z.strictObject({kind: z.literal('ACCOUNT_OPENING_CORRECTION'), ...payment, notes: text(500).min(1), direction: z.enum(['INCREASE','DECREASE'])}),
  // `sourceId` is the payment, return or opening credit being paid out.
  z.strictObject({kind: z.literal('CUSTOMER_REFUND'), ...payment, sourceId: id}),
  z.strictObject({kind: z.literal('SUPPLIER_REFUND'), ...payment, sourceId: id}),
  z.strictObject({kind: z.literal('PRODUCTION'), ...seed, productId: id, quantity, employeeId: id.optional(),
    materials: z.array(z.strictObject({materialId: id, quantity: materialQuantity,
      basis: z.enum(['ESTIMATED','MEASURED']).default('ESTIMATED').describe('Whether the quantity used was estimated or weighed.')})).max(10)
      .refine(rows => once(rows.map(row => row.materialId)), 'Use each material once.').optional()
      .describe('What was used: pure dana for a pure product; for a recycled one, bought and own recycled dana, either or both, each with its own quantity; and colour if any. Required in practice: without it the answer is 409 MATERIALS_REQUIRED.')}),
  z.strictObject({kind: z.literal('RECYCLING'), ...seed, scrapId: id, scrapQuantity: materialQuantity, danaId: id, danaQuantity: materialQuantity}),
  z.strictObject({kind: z.literal('MATERIAL_ADJUSTMENT'), ...seed, notes: text(500).min(1), materialId: id, quantity: signedQuantity}),
  z.strictObject({kind: z.literal('MATERIAL_DAMAGE'), ...seed, notes: text(500).min(1), materialId: id, quantity: materialQuantity}),
  z.strictObject({kind: z.literal('MATERIAL_COUNT'), ...seed, materialId: id, countedQuantity: exactQuantity}),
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
export const discardSchema = z.strictObject({requestId: id});
export const reversalSchema = z.strictObject({requestId: id, date, notes: text(500).min(1)});
const distinctLines = (rows: {lineId: string}[]) => new Set(rows.map(row => row.lineId)).size === rows.length;
const returnLine = {lineId: id, quantity};
export const returnQuoteSchema = z.strictObject({lines: z.array(z.strictObject(returnLine)).min(1).max(100).refine(distinctLines, 'Use each line once.')});
const refundSelection = {refund: money.default('0.00'), accountId: id.optional()};
const refundMatches = (v: {refund: string; accountId?: string}) => Boolean(v.accountId) === (parseMoney(v.refund) > 0n);
export const purchaseReturnQuoteSchema = z.strictObject({lines: z.array(z.strictObject({lineId: id,
  quantity: z.union([quantity, materialQuantity]).describe('A decimal string for materials. A whole number for the finished products on bills from before materials.')}))
  .min(1).max(100).refine(distinctLines, 'Use each line once.')});
export const purchaseReturnSchema = z.strictObject({...seed, notes: text(500).min(1), ...purchaseReturnQuoteSchema.shape, ...refundSelection})
  .refine(refundMatches, {path: ['refund'], message: 'Check the refund amount and account.'});
export const saleReturnSchema = z.strictObject({...seed, notes: text(500).min(1), ...refundSelection,
  lines: z.array(z.strictObject({...returnLine, damagedQuantity: z.number().int().min(0).max(1000000).default(0)})
    .refine(v => v.damagedQuantity <= v.quantity, {path: ['damagedQuantity'], message: 'Cannot exceed the returned quantity.'})).min(1).max(100).refine(distinctLines, 'Use each line once.')})
  .refine(refundMatches, {path: ['refund'], message: 'Check the refund amount and account.'});
export const allocationSchema = z.strictObject({requestId: id, sourceId: id,
  items: z.array(z.strictObject({invoiceId: id.optional(), documentId: id.optional(), amount: positive})
    .refine(v => Boolean(v.invoiceId) !== Boolean(v.documentId), 'Choose one document.')).min(1).max(50)
    .refine(rows => new Set(rows.map(row => row.invoiceId ?? row.documentId)).size === rows.length, 'Use each document once.')});
export const releaseSchema = z.strictObject({requestId: id, notes: text(500).min(1)});
export const costCorrectionSchema = z.strictObject({requestId: id, unitCost: positive, notes: text(500).min(1)});
export const openItemsSchema = paginationSchema.extend({side: z.enum(['documents','credits']).default('documents')});
export const transactionKind = z.enum(['PURCHASE','SUPPLIER_PAYMENT','CUSTOMER_PAYMENT','SUPPLIER_OPENING','CUSTOMER_OPENING',
  'PRODUCTION','ADJUSTMENT','DAMAGE','EXPENSE','CONTRIBUTION','WITHDRAWAL','TRANSFER',
  'SALE_RETURN','PURCHASE_RETURN','CUSTOMER_REFUND','SUPPLIER_REFUND','CUSTOMER_OPENING_CREDIT','SUPPLIER_OPENING_ADVANCE','ACCOUNT_OPENING_CORRECTION',
  'RECYCLING','MATERIAL_ADJUSTMENT','MATERIAL_DAMAGE','MATERIAL_COUNT']);
export const rangeSchema = z.strictObject({from: date.optional(), to: date.optional()})
  .refine(v => !v.from || !v.to || v.from <= v.to, 'End date must be on or after the start date.');
export const listingSchema = paginationSchema.extend({
  sort: z.enum(['date','number','amount']).default('date'), direction: z.enum(['asc','desc']).default('desc'),
  minAmount: money.optional(), maxAmount: money.optional(),
  kind: transactionKind.optional(), partyId: id.optional(), employeeId: id.optional(), productId: id.optional(), materialId: id.optional(),
  categoryId: id.optional(), from: date.optional(), to: date.optional(), search: text(100).default(''),
  // OPEN and PAID select purchase bills by what is still owed.
  status: z.enum(['DRAFT','POSTED','CANCELLED','REVERSED','REVERSAL','OPEN','PAID']).optional(),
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
// The key is optional so that clients from before it keep working. With it, a
// repeated create returns the first record instead of making a second.
export const employeeCreate = employeeSchema.extend({requestId: id.optional()});
export const categoryCreate = categorySchema.extend({requestId: id.optional()});
export const categoryUpdate = categorySchema.extend({revision});
export type TransactionInput = z.output<typeof transactionSchema>;
export type ReturnQuoteInput = z.output<typeof returnQuoteSchema>;
export type PurchaseReturnQuoteInput = z.output<typeof purchaseReturnQuoteSchema>;
export type SaleReturnInput = z.output<typeof saleReturnSchema>;
export type PurchaseReturnInput = z.output<typeof purchaseReturnSchema>;
export type AllocationInput = z.output<typeof allocationSchema>;
export type ReleaseInput = z.output<typeof releaseSchema>;
export type CostCorrectionInput = z.output<typeof costCorrectionSchema>;
export type OpenItemsQuery = z.output<typeof openItemsSchema>;
export type PostingInput = z.output<typeof postingSchema>;
export type ReversalInput = z.output<typeof reversalSchema>;
export type Listing = z.output<typeof listingSchema>;
export type LedgerQuery = z.output<typeof ledgerSchema>;
export type MasterQuery = z.output<typeof masterQuery>;
