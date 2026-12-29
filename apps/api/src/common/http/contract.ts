import { z } from 'zod';

/// The shape of every successful response, published in openapi-v1.json.
///
/// These describe what the server sends; they do not transform it. The live
/// tests check each real HTTP reply against the published document, refusing
/// any field that is missing or undocumented, so the two cannot drift.
/// Clients should still ignore fields they do not know: adding one is not a
/// breaking change.
const id = z.uuid();
const text = z.string();
const count = z.number().int();
const nullable = <T extends z.ZodType>(schema: T) => schema.nullable();
const money = z.string().regex(/^-?\d+(\.\d{1,2})?$/).describe('Exact PKR amount as a decimal string, with up to two decimal places. Never parse as a float.');
const amount = z.string().regex(/^-?\d+(\.\d{1,3})?$/).describe('Exact quantity in the material’s own unit as a decimal string, with up to three decimal places. Never parse as a float, and never add quantities of different units.');
const classification = z.enum(['PURE_DANA', 'RECYCLED_DANA_PURCHASED', 'RECYCLED_DANA_INTERNAL', 'SCRAP', 'COLOUR', 'OTHER']);
const unit = z.enum(['KG', 'G', 'L', 'PIECE', 'BAG', 'ROLL']);
const wholeText = z.string().regex(/^-?\d+$/).describe('Whole number as a string, because totals can exceed 32 bits.');
const timestamp = z.string().meta({ format: 'date-time', description: 'UTC timestamp.' });
const recordDate = z.string().regex(/^\d{4}-\d{2}-\d{2}T00:00:00\.000Z$/)
  .describe('Asia/Karachi business date sent as midnight UTC. Use only the first ten characters; never convert time zones.');
const calendarDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).describe('Asia/Karachi business date.');
const link = nullable(z.object({ id, number: count }));
const named = nullable(z.object({ name: text }));
const state = z.enum(['DRAFT', 'POSTED', 'CANCELLED']).describe('Stored state. Use `effectiveStatus` to decide what a document is.');
const documentStates = ['DRAFT', 'CANCELLED', 'REVERSED', 'REVERSAL', 'UNPAID', 'PARTIALLY_PAID', 'PAID'] as const;
const decisions = {
  acceptsReturn: z.boolean().describe('Whether goods can still be returned against this document.'),
  returnStatus: nullable(z.enum(['NONE', 'PARTIAL', 'FULL'])).describe('How much of the goods has come back, counting returns that still stand. Null unless the document is posted, not reversed and can take returns.'),
  acceptsPayment: z.boolean().describe('Whether a payment can be recorded against this document now.'),
  reversible: z.boolean().describe('Whether it can be cancelled or reversed now. False while payments, allocations, refunds or returns stand against it.'),
};
const kinds = ['PURCHASE', 'SUPPLIER_PAYMENT', 'CUSTOMER_PAYMENT', 'SUPPLIER_OPENING', 'CUSTOMER_OPENING', 'PRODUCTION', 'ADJUSTMENT', 'DAMAGE', 'EXPENSE', 'CONTRIBUTION', 'WITHDRAWAL', 'TRANSFER',
  'SALE_RETURN', 'PURCHASE_RETURN', 'CUSTOMER_REFUND', 'SUPPLIER_REFUND', 'CUSTOMER_OPENING_CREDIT', 'SUPPLIER_OPENING_ADVANCE', 'ACCOUNT_OPENING_CORRECTION',
  'RECYCLING', 'MATERIAL_ADJUSTMENT', 'MATERIAL_DAMAGE', 'MATERIAL_COUNT'] as const;
const kind = z.enum(kinds);
const issuedAs = nullable(z.object({ business: z.object({ name: text, address: text, phone: text, email: text, footer: text }),
  party: nullable(z.object({ name: text, address: text, city: text, phone: text, email: text })) }))
  .describe('Business and party details as they were when this was posted. Null on drafts and on records from before version 1.2, whose details at issue were never stored: show current details only with a note saying so.');
const child = z.object({ id, number: count, amount: money, date: recordDate, reversed: z.boolean() });
const allocation = z.object({ id, amount: money, date: recordDate, releasedOn: nullable(recordDate).describe('Set when the allocation was removed. Only allocations without it count.'), releaseReason: nullable(text),
  source: z.object({ id, number: count, kind }).describe('The payment, credit or return the money came from.'),
  target: z.object({ id, number: count, kind: z.enum(['INVOICE', ...kinds]) }).describe('The document it settles.') });

export const challenge = z.object({
  kind: z.enum(['enroll', 'verify']), challenge: text, expiresAt: timestamp,
  setupKey: text.optional().describe('Authenticator secret. Present only when `kind` is `enroll`, and shown once.'),
});
const account = z.object({ id, email: text, displayName: text, role: z.enum(['SUPER_ADMIN', 'OWNER']), isActive: z.boolean(),
  mustChangePassword: z.boolean().describe('True while the password was set by an administrator. Only changing it is allowed.') });
export const identity = z.object({ data: account, expiresAt: timestamp });
export const session = identity.extend({ token: text.optional().describe('Bearer token. Sent to native clients only; browsers receive a cookie.') });
export const recoveryStatus = z.object({ remaining: count });
export const recoveryCodes = z.object({ codes: z.array(text), remaining: count, expiresAt: timestamp,
  token: text.optional().describe('Replacement bearer token. Sent to native clients only.') });
export const renewal = z.object({ expiresAt: timestamp, absoluteExpiresAt: timestamp.describe('Renewal cannot extend the session past this moment.') });
export const sessionList = z.object({ data: z.array(z.object({ id, clientType: z.enum(['WEB', 'NATIVE']), createdAt: timestamp, expiresAt: timestamp, current: z.boolean() })) });
export const access = z.object({ role: z.enum(['SUPER_ADMIN', 'OWNER']), permissions: z.array(text) });
export const userSummary = z.array(z.object({ role: z.enum(['SUPER_ADMIN', 'OWNER']), isActive: z.boolean(), count }));

const master = { id, name: text, notes: text, isActive: z.boolean(), revision: count, createdAt: timestamp, updatedAt: timestamp };
const variant = nullable(z.enum(['PURE', 'RECYCLED'])).describe('Made from pure or recycled dana. Null when not yet classified.');
export const productWrite = z.object({ ...master, size: text, variant, sellingPrice: money, costPrice: nullable(money).describe('Null when the cost is unknown. Unknown is not zero.'), lowStockThreshold: nullable(count) });
export const product = productWrite.extend({ stock: nullable(z.object({ quantity: count })) });
export const material = z.object({ ...master, classification, unit, quantity: amount.describe('Stock on hand, in `unit`.'), lowStockThreshold: nullable(amount) });
export const materialMovement = z.object({ id, materialId: id, transactionId: nullable(id), requestId: nullable(id), date: recordDate, kind: text, quantity: amount, notes: text, actorId: id, createdAt: timestamp });
export const materialMovementRow = materialMovement.extend({ actorName: nullable(text) });
export const materialReport = z.object({ id, name: text, classification, unit, opening: amount.describe('Before the first day, plus opening stock recorded in the period.'), purchased: amount, returned: amount.describe('Sent back to suppliers.'),
  recycled: amount.describe('Made here from scrap.'), used: amount.describe('Used in production or recycling. Production quantities are usually estimates.'), damaged: amount, adjusted: amount.describe('Adjustments and physical counts.'), closing: amount });
export const party = z.object({ ...master, contactName: text, phone: text, email: text, address: text, city: text });

export const price = z.object({ customerId: id, productId: id, rate: nullable(money), legacyBundleRate: nullable(money).describe('Rate per bundle from before the unit cutover. Never use it as a unit rate.'), revision: count, updatedAt: timestamp });
export const pricedProduct = price.extend({ product: z.object({ id, name: text, size: text, variant, isActive: z.boolean() }) });
const invoiceFields = {
  id, number: count, requestId: id, customerId: id, customerName: text, date: recordDate, total: money, state,
  subtotal: nullable(money), discount: money, charges: money, postedBy: nullable(id), postedAt: nullable(timestamp),
  cancelledBy: nullable(id), cancelledOn: nullable(recordDate), cancellationReason: nullable(text), received: money, notes: text,
  actorId: id, createdAt: timestamp, reversesId: nullable(id).describe('Set on a reversal: the invoice it reverses.'),
  reversal: link.describe('Set on a reversed invoice: the invoice that reversed it.'),
  credited: money.describe('Settled by allocated payments, credits and returns, not by a receipt.'),
  settled: nullable(money).describe('`received` plus `credited`.'),
  effectiveStatus: z.enum(documentStates).describe('How far the document is settled, by money or by returns. See `returnStatus` for goods.'),
  outstanding: money.describe('What can still be collected. Zero unless the invoice is issued and not reversed.'),
  acceptsPayment: decisions.acceptsPayment, reversible: decisions.reversible,
};
export const invoice = z.object(invoiceFields);
const receiptFields = {
  id, number: count, requestId: id, invoiceId: id, date: recordDate, amount: money, method: z.enum(['CASH', 'BANK']), notes: text,
  actorId: id, createdAt: timestamp, accountId: nullable(id).describe('Null on receipts from before payment accounts existed. They appear in no account ledger.'),
  reversedOn: nullable(recordDate), reversedBy: nullable(id), reversedAt: nullable(timestamp), reversalReason: nullable(text), reference: text, account: named, issuedAs,
};
export const invoiceDetail = z.object({ ...invoiceFields, ...decisions, issuedAs,
  lines: z.array(z.object({ id, invoiceId: id, productId: id, productName: text, quantity: count,
    cansPerBundle: nullable(count).describe('Set only on lines from before the unit cutover, whose `quantity` counts bundles.'),
    units: count.describe('Quantity in single units, whatever the line counts.'), rate: money, total: money, unitCost: nullable(money),
    returned: count.describe('How many have come back in returns that still stand.') })),
  receipts: z.array(z.object(receiptFields)), returns: z.array(child).describe('Partial returns against this invoice.'), allocations: z.array(allocation) });
export const receipt = z.object({ ...receiptFields, invoice: z.object({ customerName: text, number: count }) });

export const stockLevel = z.object({ id, name: text, size: text, variant, isActive: z.boolean(), lowStockThreshold: nullable(count), stock: nullable(z.object({ quantity: count })) });
export const movement = z.object({ id, productId: id, invoiceId: nullable(id), requestId: nullable(id), date: recordDate, kind: text, quantity: count,
  cansPerBundle: nullable(count), notes: text, actorId: id, createdAt: timestamp, transactionId: nullable(id) });
export const movementRow = movement.extend({ units: count.describe('Movement in single units.'), actorName: nullable(text) });

export const transaction = z.object({
  id, number: count, kind, state, date: recordDate, subtotal: money, discount: money, charges: money, amount: money, reference: text, notes: text, partyName: text,
  customerId: nullable(id), supplierId: nullable(id), employeeId: nullable(id), categoryId: nullable(id), incomingId: nullable(id), outgoingId: nullable(id),
  billId: nullable(id), reversesId: nullable(id), actorId: id, createdAt: timestamp, postedAt: nullable(timestamp), postedBy: nullable(id),
  lines: z.array(z.object({ id, transactionId: id, productId: id, productName: text, quantity: count, rate: money, total: money,
    unitCost: nullable(money).describe('Standard cost fixed when this was posted, on damage, adjustments and sales returns. Null means unknown, not zero.'),
    saleLineId: nullable(id), purchaseLineId: nullable(id).describe('On a return: the original line.'),
    discount: money, charges: money.describe('On a return: this quantity’s share of the document’s discount and charges. The credit is `total` - `discount` + `charges`.'),
    costCorrections: z.array(z.object({ id, previousCost: nullable(money), correctedCost: money, reason: text, date: recordDate, actorId: id, createdAt: timestamp }))
      .describe('On damage posted without a cost: costs supplied later, oldest first. The last one is used in reports; `unitCost` stays null.'),
    damagedQuantity: count.describe('On a sales return: how many of `quantity` came back unsaleable and did not enter stock.'),
    returned: count.describe('On a purchase bill: how many have been sent back in returns that still stand.') })),
  supplies: z.array(z.object({ id, transactionId: id, position: count, materialId: nullable(id), categoryId: nullable(id), category: named,
    description: text.describe('The material’s name when this was recorded, or what the service was.'), classification: nullable(classification), unit: nullable(unit),
    quantity: amount.describe('Signed: negative leaves stock.'), rate: money, total: money, discount: money, charges: money,
    basis: z.enum(['ENTERED', 'ESTIMATED', 'MEASURED', 'COUNTED']).describe('How the quantity is known. Production records estimates unless told otherwise.'),
    bookQuantity: nullable(amount), countedQuantity: nullable(amount), purchaseLineId: nullable(id), returned: amount }))
    .describe('Materials bought, used, made or corrected, and services on a bill. `lines` holds finished products only.'),
  category: named, employee: named, incoming: named, outgoing: named,
  payments: z.array(z.object({ id, number: count, amount: money, reversesId: nullable(id), date: recordDate })), reversal: link,
  invoiceId: nullable(id), invoice: link.describe('On a sales return: the invoice it came from.'),
  sourceId: nullable(id), source: nullable(z.object({ id, number: count, kind })).describe('On a purchase return: the bill. On a refund: the payment or credit it was paid from.'),
  allocations: z.array(allocation).describe('Documents this payment or credit settles.'), settlements: z.array(allocation).describe('Payments and credits that settle this bill or opening balance.'),
  refunds: z.array(child), returns: z.array(child).describe('Partial returns against this bill.'),
  available: nullable(money).describe('What is left of a payment or credit to allocate or refund. Null for kinds that carry no credit.'), issuedAs,
  effectiveStatus: z.enum(['POSTED', ...documentStates]).describe('Purchase bills use the payment states; every other kind is POSTED, REVERSED or REVERSAL.'),
  outstanding: nullable(money).describe('What is still owed on a purchase bill or opening balance. Null for every other kind.'),
  status: nullable(z.enum(['PAID', 'PARTIALLY_PAID', 'UNPAID'])).describe('Payment state of a live purchase bill, otherwise null. Prefer `effectiveStatus`.'), ...decisions,
});
export const returnQuote = z.object({ subtotal: money, discount: money, charges: money, amount: money.describe('What the return is worth.'),
  appliedToBalance: money.describe('Taken off what the document still has outstanding.'), excess: money.describe('The rest: kept as credit, or refunded in part or whole.'),
  lines: z.array(z.object({ lineId: id, quantity: count, total: money, discount: money, charges: money, net: money })) });
export const purchaseReturnQuote = returnQuote.extend({ lines: z.array(z.object({ lineId: id, quantity: z.union([count, amount]).describe('As a decimal string for materials, a whole number for finished products.'),
  total: money, discount: money, charges: money, net: money })) });
export const openItem = z.object({ kind: z.enum(['INVOICE', ...kinds]), id, number: count, date: calendarDate, amount: money, remaining: money.describe('Still outstanding on a document, or still unallocated on a credit.') });
export const openItemExtras = { name: text, owed: money.describe('Outstanding on all open documents.'), unallocated: money.describe('All payments and credits not yet allocated or refunded.'),
  balance: money.describe('The ledger balance. Always `owed` minus `unallocated`.') };
export const requestResult = z.object({ requestId: id, committed: z.boolean(), action: nullable(text), resultId: nullable(id), committedAt: nullable(timestamp) });
export const ledgerEntry = z.object({ id, date: calendarDate, kind: text, reference: text, notes: nullable(text), amount: money, balance: money.describe('Running balance after this entry, ordered by business date and then by when it was posted.') });
export const ledgerExtras = { name: text, opening: money.describe('Balance before the first day of the range.'), balance: money.describe('Balance at the end of the last day of the range.') };

export const paymentAccount = z.object({ id, name: text, kind: z.enum(['CASH', 'BANK']), details: text, openingBalance: money, openingDate: recordDate,
  isActive: z.boolean(), revision: count, actorId: id, createdAt: timestamp, balance: money });
export const employee = z.object({ id, name: text, phone: text, address: text, joiningDate: recordDate, designation: text, employmentType: text, notes: text, isActive: z.boolean(), revision: count });
export const category = z.object({ id, name: text, isActive: z.boolean(), revision: count });
export const register = z.union([paymentAccount, employee, category]);
export const settings = z.object({ id: count, name: text, phone: text, email: text, address: text, invoiceFooter: text, revision: count });
export const user = account.extend({ createdAt: timestamp, updatedAt: timestamp });
export const auditEntry = z.object({ id, actorId: id, subjectId: text, action: text, createdAt: timestamp, actorName: nullable(text), subjectName: nullable(text) });

const labelled = z.array(z.object({ label: text, amount: money }));
export const summary = z.object({
  asOf: calendarDate.describe('The day whose close `positions`, `stock` and `lowStock` describe.'),
  costBasis: z.literal('STANDARD_COST_AT_SALE'), valuationBasis: z.literal('CURRENT_STANDARD_COST'),
  financial: z.object({ sales: money, returns: money, discounts: money, purchases: money.describe('All supplier bills less returns, as in the supplier ledgers. Not part of `net`.'), expenses: money.describe('Recorded expenses and `billedExpenses`.'),
    billedExpenses: money.describe('Services and unstocked supplies on supplier bills. Also inside `purchases`.'), cogs: nullable(money), gross: nullable(money), net: nullable(money).describe('`gross` - `inventoryLoss` - `expenses`. An estimate, from standard costs.'),
    inventoryLoss: nullable(money).describe('Standard cost of damaged stock and of returned goods that could not be resold. Null when any of it has no recorded cost. Not part of `cogs` or `expenses`.'),
    inventoryLossKnown: money.describe('The part of the loss whose cost is recorded.'),
    uncostedLosses: count.describe('How many loss entries have no recorded cost.') }),
  positions: z.object({ receivable: money, payable: money, customerCredits: money, supplierAdvances: money, cash: money, bank: money, invoiceCount: count, billCount: count,
    invoiceOutstanding: money.describe('Owed on open invoices. Differs from `receivable` by opening balances and payments not tied to an invoice.'),
    billOutstanding: money.describe('Owed on open bills. Differs from `payable` by opening balances and payments not tied to a bill.'),
    customerOpening: money.describe('Still outstanding on customer opening balances.'), supplierOpening: money.describe('Still outstanding on supplier opening balances.'),
    customerUnallocated: money.describe('Customer payments and credits not yet allocated or refunded. `receivable` - `customerCredits` = `invoiceOutstanding` + `customerOpening` - `customerUnallocated`.'),
    supplierUnallocated: money.describe('The same for suppliers.') }),
  stock: z.object({ quantity: wholeText, tracked: count, low: count, valuation: nullable(money) }),
  lowStock: z.array(z.object({ id, name: text, quantity: count, threshold: count })),
  lowMaterials: z.array(z.object({ id, name: text, unit, quantity: amount, threshold: amount })),
  trend: z.array(z.object({ date: calendarDate, sales: money, purchases: money, expenses: money, production: wholeText })),
  series: z.object({ step: z.enum(['day', 'month']).describe('Days for a period of up to 46 days, otherwise months.'),
    points: z.array(z.object({ date: calendarDate.describe('The day, or the first day of the month.'), sales: money, purchases: money, expenses: money, production: wholeText,
      cogs: nullable(money), inventoryLoss: nullable(money), net: nullable(money) })) }).describe('The figures of `financial` over time, by the same rules, for charts. Quiet days are included, and quiet months after the first active one; nothing after today. A cost is null only for the step that lacks it.'),
  expenses: labelled, cashFlow: labelled,
});
export const breakdownRow = z.object({ id, name: text, amount: money.describe('PKR, or units for the production groupings.'), net: nullable(money) });
