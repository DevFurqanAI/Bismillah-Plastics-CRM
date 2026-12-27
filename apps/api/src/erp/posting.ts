import { createHash } from 'node:crypto';
import { ApiError } from '../common/http/api-error.js';
import { formatMoney, parseMoney } from '../common/utils/money.js';
import { hasPermissions, type Permission } from '../auth/access-policy.js';
import type { Prisma, PrismaClient } from '../generated/prisma/client.js';

export type Tx = Prisma.TransactionClient;
/// Matches the transaction timeout below: the lock wait and the posting work
/// share one budget, so neither is cut short by the pool's per-statement cap.
export const POSTING_TIMEOUT_MS = 20000;
export const day = (value: string) => new Date(value + 'T00:00:00.000Z');
export function conflict(code: string, message: string): never { throw new ApiError(code, message, 409); }
export function found<T>(row: T | null): T {
  if (!row) throw new ApiError('NOT_FOUND', 'Record not found.', 404);
  return row;
}
export function active<T extends {isActive: boolean}>(row: T): T {
  if (!row.isActive) conflict('INACTIVE_RECORD', 'Select active records.');
  return row;
}

/// Serialises every money- and stock-moving write behind one advisory lock.
///
/// The pool caps each statement (see POSTING_TIMEOUT_MS and the database
/// service), which is right for ordinary queries and wrong for this one: the
/// lock statement *blocks* until the lock frees, so the pool's cap would kill
/// a legitimate wait long before the transaction's own budget expired. Raising
/// it for the remainder of this transaction makes the 20s/10s budget below mean
/// what it says. SET LOCAL reverts at commit or rollback, so no other query is
/// affected.
export async function lockPosting(tx: Tx) {
  await tx.$executeRawUnsafe(`SET LOCAL statement_timeout = ${POSTING_TIMEOUT_MS}`);
  await tx.$queryRaw`SELECT pg_advisory_xact_lock(80364001)::text`;
}

/// Confirms the caller may still do this, after any wait for the lock.
///
/// The guard checked when the request arrived, but a posting can then queue
/// behind others for seconds, and the account may be deactivated or lose its
/// role meanwhile. The policy: a write is decided by the caller's access at the
/// moment it runs. The row is share-locked, so an access change either lands
/// first and stops the write, or waits for it to finish.
export async function requireActor(tx: Tx, actorId: string, permission: Permission) {
  const [actor] = await tx.$queryRaw<{role: string; is_active: boolean; must_change_password: boolean}[]>`
    SELECT role::text, is_active, must_change_password FROM app_users WHERE id = ${actorId}::uuid FOR SHARE`;
  if (!actor?.is_active || actor.must_change_password || !hasPermissions(actor.role, [permission])) {
    throw new ApiError('ACCESS_CHANGED', 'Your access changed before this could be saved. Sign in again.', 403);
  }
}

/// The state every client should act on, derived in one place.
///
/// `state` alone is not enough: a reversal is a separate linked row, so both a
/// reversed document and its reversal still read POSTED.
export function documentStatus(row: {state: string; reversesId: string | null; reversal: unknown}, total: bigint, paid: bigint) {
  const live = row.state === 'POSTED' && !row.reversesId && !row.reversal;
  const outstanding = live ? total - paid : 0n;
  return {
    effectiveStatus: row.state === 'DRAFT' ? 'DRAFT' : row.state === 'CANCELLED' ? 'CANCELLED'
      : row.reversesId ? 'REVERSAL' : row.reversal ? 'REVERSED'
      : outstanding <= 0n ? 'PAID' : paid > 0n ? 'PARTIALLY_PAID' : 'UNPAID',
    outstanding: formatMoney(outstanding),
    acceptsPayment: outstanding > 0n,
    reversible: row.state !== 'CANCELLED' && !row.reversesId && !row.reversal && paid === 0n,
  } as const;
}

export const settingsDefault = {id: 1, name: 'Bismillah Plastics', phone: '', email: '', address: '', invoiceFooter: '', revision: 0};
type Party = {name: string; address: string; city: string; phone: string; email: string};
/// The business and party details to keep with a document from the moment it is
/// posted, so that a reprint years later still shows what was issued. Documents
/// from before this existed have none, and none is made up for them.
export async function issuedAs(tx: Pick<Tx, 'businessSettings'>, party?: Party | null) {
  const {name, address, phone, email, invoiceFooter} = await tx.businessSettings.findUnique({where: {id: 1}}) ?? settingsDefault;
  return {business: {name, address, phone, email, footer: invoiceFooter},
    party: party ? {name: party.name, address: party.address, city: party.city, phone: party.phone, email: party.email} : null};
}

/// Marks a request key that its owner gave up before anything was recorded.
export const DISCARDED = 'DISCARDED';

/// Gives up a request key for good, unless its posting was recorded.
///
/// Looking for a record is not enough: the original can still be waiting for
/// the lock, or not have arrived. This waits its turn behind whatever is being
/// posted, then takes the key itself, so an original that comes later is
/// refused. Returns the recorded request, or null once the key is dead.
export async function discardRequest(db: PrismaClient, id: string, actorId: string) {
  return db.$transaction(async tx => {
    await lockPosting(tx);
    await requireActor(tx, actorId, 'erp.write');
    const prior = await tx.erpRequest.findUnique({where: {id}});
    if (prior && prior.actorId !== actorId) conflict('REQUEST_REUSED', 'This submission key is already used.');
    if (prior) return prior.action === DISCARDED ? null : prior;
    // No result exists, so the key stands in for it. No posting can have this
    // fingerprint, which also stops an API from before this rule.
    await tx.erpRequest.create({data: {id, actorId, fingerprint: DISCARDED, resultId: id, action: DISCARDED}});
    return null;
  }, {timeout: POSTING_TIMEOUT_MS, maxWait: 10000});
}

export async function post<T>(
  db: PrismaClient, action: string, actorId: string, permission: Permission, input: {requestId: string},
  create: (tx: Tx) => Promise<string>, read: (tx: Tx, id: string) => Promise<T>,
) {
  const fingerprint = createHash('sha256').update(JSON.stringify([action, input])).digest('hex');
  return db.$transaction(async tx => {
    await lockPosting(tx);
    await requireActor(tx, actorId, permission);
    const prior = await tx.erpRequest.findUnique({where: {id: input.requestId}});
    if (prior) {
      if (prior.actorId === actorId && prior.action === DISCARDED) {
        conflict('REQUEST_DISCARDED', 'This entry was discarded and has not been saved. Enter it again if it is still needed.');
      }
      if (prior.actorId !== actorId || prior.fingerprint !== fingerprint) {
        conflict('REQUEST_REUSED', 'This submission key is already used.');
      }
      return {data: await read(tx, prior.resultId)};
    }
    const resultId = await create(tx);
    await tx.erpRequest.create({data: {id: input.requestId, actorId, fingerprint, resultId, action: action.split(':')[0]}});
    return {data: await read(tx, resultId)};
  }, {timeout: POSTING_TIMEOUT_MS, maxWait: 10000});
}

export async function paymentAccount(tx: Tx, id: string, date: Date, allowInactive = false) {
  const account = found(await tx.paymentAccount.findUnique({where: {id}}));
  if (!allowInactive) active(account);
  if (date < account.openingDate) conflict('ACCOUNT_DATE', 'The date precedes the account opening.');
  return account;
}

export async function checkAccount(tx: Tx, id?: string | null) {
  if (!id) return;
  const rows = await tx.$queryRaw<{negative: boolean}[]>`
    SELECT EXISTS (
      SELECT 1 FROM (
        SELECT sum(sum(amount)) OVER (ORDER BY date) AS balance
        FROM account_entries WHERE account_id = ${id}::uuid GROUP BY date
      ) days WHERE balance < 0
    ) AS negative`;
  if (rows[0].negative) conflict('INSUFFICIENT_FUNDS', 'This would make the account balance negative at day end.');
}

export async function lockedProduct(tx: Tx, id: string) {
  await tx.$queryRaw`SELECT id FROM products WHERE id = ${id}::uuid FOR UPDATE`;
  return found(await tx.product.findUnique({where: {id}}));
}

export async function moveStock(tx: Tx, input: {
  productId: string; quantity: number; date: Date; kind: string; actorId: string;
  notes?: string; transactionId?: string; invoiceId?: string; requestId?: string;
}, allowInactive = false) {
  const product = await lockedProduct(tx, input.productId);
  if (!allowInactive) active(product);
  const later = await tx.stockMovement.findFirst({where: {productId: product.id, date: {gt: input.date}}, select: {id: true}});
  if (later) conflict('STOCK_DATE_CONFLICT', 'The date precedes an existing movement for ' + product.name + '.');
  const stock = await tx.finishedStock.findUnique({where: {productId: product.id}});
  const quantity = (stock?.quantity ?? 0) + input.quantity;
  if (quantity < 0) conflict('INSUFFICIENT_STOCK', 'Insufficient stock for ' + product.name + '.');
  if (quantity > 2147483647) conflict('STOCK_LIMIT', 'Stock quantity exceeds the supported limit.');
  if (input.kind === 'OPENING' && stock) conflict('OPENING_EXISTS', 'Stock has already been established for this product.');
  await tx.finishedStock.upsert({where: {productId: product.id}, create: {productId: product.id, quantity}, update: {quantity}});
  return tx.stockMovement.create({data: input});
}

export function totals(lines: {quantity: number; rate: string}[], discount: string, charges: string) {
  const subtotal = lines.reduce((sum, item) => sum + BigInt(item.quantity) * parseMoney(item.rate), 0n);
  const deducted = parseMoney(discount);
  const total = subtotal - deducted + parseMoney(charges);
  if (subtotal < deducted || total <= 0n) throw new Error('Discount cannot exceed subtotal and the total must be positive.');
  return {subtotal: formatMoney(subtotal), discount, charges, amount: formatMoney(total)};
}
