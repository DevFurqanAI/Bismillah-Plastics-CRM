import { Injectable } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client.js';
import { DatabaseService } from '../database/database.service.js';
import { businessDateAt } from '../common/utils/business-date.js';
import { formatMoney, parseMoney } from '../common/utils/money.js';
import { paginated, paginationOffset, single } from '../common/pagination/pagination.js';
import { documentNumber, literalSearch } from '../masters/master.schemas.js';
import { productLabel } from '../common/utils/search.js';
import { active, checkAccount, conflict, day, DISCARDED, discardRequest, found, issuedAs, lockedProduct, moveStock, paymentAccount, post, totals, type Tx } from './posting.js';
import { checkUnit, consumption, lineTotal, lockedMaterial, moveMaterial, purchaseLines, quantityOf, recycling, snapshot } from './materials.js';
import { formatQuantity, parseQuantity } from '../common/utils/quantity.js';
import { allocate, billSettled, creditsAt, documentsAt, loadTransaction, moneyOf, readTransaction, refund, release, transactionDetail as detail, viewTransaction, type Scope } from './settlement.js';
import type { AllocationInput, LedgerQuery, Listing, OpenItemsQuery, PostingInput, ReleaseInput, ReversalInput, TransactionInput, CostCorrectionInput } from './erp.schemas.js';

const dateRange = (q: {from?: string; to?: string}) => ({gte: q.from ? day(q.from) : undefined, lte: q.to ? day(q.to) : undefined});

async function supplierPayment(tx: Tx, input: {
  supplierId: string; partyName: string; amount: string; outgoingId: string;
  billId?: string; actorId: string; date: Date; notes: string; reference: string; issuedAs: Awaited<ReturnType<typeof issuedAs>>;
}) {
  await paymentAccount(tx, input.outgoingId, input.date);
  if (input.billId) {
    const bill = found(await tx.businessTransaction.findUnique({where: {id: input.billId}, include: detail}));
    if (bill.kind !== 'PURCHASE' || bill.supplierId !== input.supplierId || bill.reversesId ||
        bill.reversal || bill.state !== 'POSTED' || input.date < bill.date) {
      conflict('INVALID_BILL', 'Choose a posted purchase bill for this supplier and check the payment date.');
    }
    if (billSettled(bill) + parseMoney(input.amount) > moneyOf(bill.amount)) conflict('OVERPAYMENT', 'Payment exceeds the bill balance.');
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
  const issued = await issuedAs(tx, supplier);
  // A draft from before materials would put bought goods into finished stock.
  if (bill.lines.length) conflict('LEGACY_PURCHASE', 'This draft lists finished products. Cancel it and enter the bill again with materials or services.');
  for (const item of bill.supplies) {
    if (item.materialId) await moveMaterial(tx, {materialId: item.materialId, quantity: quantityOf(item.quantity), date: bill.date, kind: 'PURCHASE', transactionId: id, actorId});
  }
  await tx.businessTransaction.update({where: {id}, data: {state: 'POSTED', postedAt: new Date(), postedBy: actorId, partyName: supplier.name, issuedAs: issued}});
  if (input.accountId) await supplierPayment(tx, {supplierId: supplier.id, partyName: supplier.name, issuedAs: issued, date: bill.date, amount: input.paid,
    outgoingId: input.accountId, billId: id, notes: 'Paid when received', reference: bill.reference, actorId});
}

@Injectable()
export class ErpService {
  constructor(private readonly database: DatabaseService) {}
  private db() { return this.database.requireClient(); }

  /// Bills by whether anything is still owed. Payments are linked rows, so the
  /// comparison needs SQL. Every matching id is loaded, which is fine for the
  /// thousands of bills this business can have; move the whole list query to
  /// SQL if it ever reaches the 32,767 parameters PostgreSQL allows.
  private async billsWhere(open: boolean) {
    const rows = await this.db().$queryRaw<{id: string}[]>`
      SELECT id FROM (${documentsAt('9999-12-31')}) d WHERE kind = 'PURCHASE' AND (remaining > 0) = ${open}`;
    return rows.map(row => row.id);
  }

  /// What became of a submission whose reply never arrived.
  ///
  /// `committed: false` means only "not yet": the original may still be on its
  /// way. Resubmitting the same body with the same requestId is always safe and
  /// settles it. Another account's request is reported as not committed.
  async request(id: string, actorId: string) {
    const row = await this.db().erpRequest.findFirst({where: {id, actorId}});
    return this.requestResult(id, row?.action === DISCARDED ? null : row);
  }

  /// Gives a submission up. Unlike the lookup, `committed: false` is final here.
  async discardRequest(id: string, actorId: string) {
    return this.requestResult(id, await discardRequest(this.db(), id, actorId));
  }

  private requestResult(id: string, row: {action: string | null; resultId: string; createdAt: Date} | null) {
    return single({requestId: id, committed: row !== null, action: row?.action ?? null, resultId: row?.resultId ?? null, committedAt: row?.createdAt ?? null});
  }

  async list(q: Listing) {
    const number = documentNumber(q.search);
    const status: Prisma.BusinessTransactionWhereInput = q.status === undefined ? {}
      : q.status === 'DRAFT' || q.status === 'CANCELLED' ? {state: q.status}
      : q.status === 'REVERSAL' ? {reversesId: {not: null}}
      : q.status === 'REVERSED' ? {reversal: {isNot: null}}
      : q.status === 'POSTED' ? {state: 'POSTED', reversesId: null, reversal: null}
      : {id: {in: await this.billsWhere(q.status === 'OPEN')}};
    const where: Prisma.BusinessTransactionWhereInput = {
      kind: q.kind, date: dateRange(q),
      amount: q.minAmount||q.maxAmount ? {gte:q.minAmount,lte:q.maxAmount} : undefined,
      employeeId: q.employeeId, categoryId: q.categoryId,
      ...(q.productId ? {lines: {some: {productId: q.productId}}} : {}),
      ...(q.materialId ? {supplies: {some: {materialId: q.materialId}}} : {}),
      AND: [
        q.partyId ? {OR: [{supplierId: q.partyId}, {customerId: q.partyId}]} : {},
        status,
        q.search ? {OR: [...['reference','partyName','notes'].map(key => ({[key]: {contains: literalSearch(q.search), mode: 'insensitive'}})),
          {lines: {some: {productName: {contains: literalSearch(q.search), mode: 'insensitive'}}}},
          {supplies: {some: {description: {contains: literalSearch(q.search), mode: 'insensitive'}}}},
          ...(number ? [{number}] : [])]} : {},
      ],
    };
    const db = this.db();
    const [data, total] = await db.$transaction([
      db.businessTransaction.findMany({where, include: detail, orderBy: [{[q.sort]:q.direction}, {number: 'desc'}], ...paginationOffset(q)}),
      db.businessTransaction.count({where}),
    ], {isolationLevel: 'RepeatableRead'});
    return paginated(data.map(viewTransaction), q, total);
  }

  async get(id: string) {
    return single(viewTransaction(await loadTransaction(this.db(), id)));
  }

  create(input: TransactionInput, actorId: string) {
    return post(this.db(), 'BUSINESS_CREATE', actorId, 'erp.write', input, async tx => {
      const base = {date: day(input.date), notes: input.notes, reference: input.reference, actorId};
      const stamp = {postedAt: new Date(), postedBy: actorId, issuedAs: await issuedAs(tx)};
      const kind = input.kind;
      if (kind === 'PURCHASE') {
        const supplier = active(found(await tx.supplier.findUnique({where: {id: input.supplierId}})));
        const supplies = await purchaseLines(tx, input.lines, input.discount, input.charges);
        const bill = await tx.businessTransaction.create({data: {...base, kind, supplierId: supplier.id,
          state: 'DRAFT', partyName: supplier.name, ...totals(input.lines.map(lineTotal), input.discount, input.charges), supplies: {create: supplies}}});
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
        if (kind === 'PRODUCTION' && !input.materials) {
          conflict('MATERIALS_REQUIRED', 'Production now records the dana and colour used. Reload the page or install the latest app.');
        }
        const supplies = kind === 'PRODUCTION' ? await consumption(tx, product, input.materials!) : [];
        const record = await tx.businessTransaction.create({data: {...base, ...stamp, kind, employeeId, supplies: {create: supplies},
          lines: {create: {productId: product.id, productName: productLabel(product), quantity, rate: '0', total: '0',
            // Fixed here, so a later change of cost cannot rewrite a past loss.
            // Production is not costed: finished goods enter at standard cost.
            unitCost: kind === 'PRODUCTION' ? null : product.costPrice}}}});
        await moveStock(tx, {date: base.date, notes: base.notes, actorId, productId: product.id, kind, quantity, transactionId: record.id});
        for (const item of supplies) {
          await moveMaterial(tx, {date: base.date, notes: base.notes, actorId, transactionId: record.id, materialId: item.materialId, quantity: parseQuantity(item.quantity), kind: 'CONSUMPTION'});
        }
        return record.id;
      }
      if (kind === 'RECYCLING') {
        const supplies = await recycling(tx, input);
        const record = await tx.businessTransaction.create({data: {...base, ...stamp, kind, supplies: {create: supplies}}});
        for (const item of supplies) {
          await moveMaterial(tx, {date: base.date, notes: base.notes, actorId, transactionId: record.id, materialId: item.materialId, quantity: parseQuantity(item.quantity),
            kind: item.position ? 'RECYCLED' : 'SCRAP_USED'});
        }
        return record.id;
      }
      if (kind === 'MATERIAL_ADJUSTMENT' || kind === 'MATERIAL_DAMAGE' || kind === 'MATERIAL_COUNT') {
        const material = active(await lockedMaterial(tx, input.materialId));
        // A count is compared with the book as it stands here, under the lock.
        const book = quantityOf(material.quantity), counted = kind === 'MATERIAL_COUNT' ? parseQuantity(input.countedQuantity) : 0n;
        const quantity = kind === 'MATERIAL_COUNT' ? counted - book : parseQuantity(input.quantity) * (kind === 'MATERIAL_DAMAGE' ? -1n : 1n);
        const record = await tx.businessTransaction.create({data: {...base, ...stamp, kind, supplies: {create: {...snapshot(material), position: 0, quantity: formatQuantity(quantity),
          ...(kind === 'MATERIAL_COUNT' ? {basis: 'COUNTED', bookQuantity: formatQuantity(book), countedQuantity: input.countedQuantity} : {})}}}});
        if (kind === 'MATERIAL_COUNT') {
          checkUnit(material, counted);
          if (await tx.materialMovement.findFirst({where: {materialId: material.id, date: {gt: base.date}}, select: {id: true}})) {
            conflict('STOCK_DATE_CONFLICT', 'Stock of ' + material.name + ' has moved since that date, so the count cannot be compared with it.');
          }
        }
        // A count that agrees is still worth keeping, but moves nothing.
        if (quantity) await moveMaterial(tx, {date: base.date, notes: base.notes, actorId, transactionId: record.id, materialId: material.id, quantity,
          kind: kind.slice('MATERIAL_'.length)});
        return record.id;
      }
      if (kind === 'SUPPLIER_PAYMENT') {
        const supplier = found(await tx.supplier.findUnique({where: {id: input.supplierId}}));
        return (await supplierPayment(tx, {...base, issuedAs: await issuedAs(tx, supplier), supplierId: supplier.id, partyName: supplier.name, billId: input.billId,
          amount: input.amount, outgoingId: input.accountId})).id;
      }
      if (kind === 'CUSTOMER_OPENING' || kind === 'SUPPLIER_OPENING' || kind === 'CUSTOMER_OPENING_CREDIT' || kind === 'SUPPLIER_OPENING_ADVANCE') {
        const party = 'customerId' in input ? {customerId: input.customerId} : {supplierId: input.supplierId};
        const record = found('customerId' in input ? await tx.customer.findUnique({where: {id: input.customerId}}) : await tx.supplier.findUnique({where: {id: input.supplierId}}));
        // One opening position per party, whichever way it points.
        if (await tx.businessTransaction.findFirst({where: {...party, reversesId: null, reversal: null,
          kind: {in: ['CUSTOMER_OPENING','CUSTOMER_OPENING_CREDIT','SUPPLIER_OPENING','SUPPLIER_OPENING_ADVANCE']}}})) {
          conflict('OPENING_EXISTS', 'An opening balance has already been recorded for this party. Reverse it before recording another.');
        }
        return (await tx.businessTransaction.create({data: {...base, ...stamp, kind, ...party, partyName: record.name, amount: input.amount, issuedAs: await issuedAs(tx, record)}})).id;
      }

      await paymentAccount(tx, input.accountId, base.date);
      if (kind === 'CUSTOMER_REFUND' || kind === 'SUPPLIER_REFUND') {
        const source = await loadTransaction(tx, input.sourceId);
        const party = source.customerId ? await tx.customer.findUnique({where: {id: source.customerId}})
          : source.supplierId ? await tx.supplier.findUnique({where: {id: source.supplierId}}) : null;
        const {id} = await refund(tx, {...base, sourceId: input.sourceId, amount: input.amount, accountId: input.accountId, issuedAs: await issuedAs(tx, party)},
          kind === 'CUSTOMER_REFUND' ? 'customers' : 'suppliers');
        if (kind === 'CUSTOMER_REFUND') await checkAccount(tx, input.accountId);
        return id;
      }
      const incoming = kind === 'CUSTOMER_PAYMENT' || kind === 'CONTRIBUTION' || (kind === 'ACCOUNT_OPENING_CORRECTION' && input.direction === 'INCREASE');
      const incomingId = kind === 'TRANSFER' ? input.destinationId : incoming ? input.accountId : undefined;
      const outgoingId = incoming ? undefined : input.accountId;
      if (kind === 'TRANSFER') await paymentAccount(tx, input.destinationId, base.date);
      const customer = kind === 'CUSTOMER_PAYMENT' ? found(await tx.customer.findUnique({where: {id: input.customerId}})) : undefined;
      const party = customer ? {customerId: customer.id, partyName: customer.name, issuedAs: await issuedAs(tx, customer)} : {};
      const categoryId = kind === 'EXPENSE'
        ? active(found(await tx.expenseCategory.findUnique({where: {id: input.categoryId}}))).id : undefined;
      const result = await tx.businessTransaction.create({data: {...base, ...stamp, ...party, kind, amount: input.amount,
        incomingId, outgoingId, categoryId}});
      await checkAccount(tx, outgoingId);
      return result.id;
    }, readTransaction);
  }

  /// Allocation is bookkeeping done today about documents already posted, so it
  /// is always dated today and cannot disturb an earlier period.
  allocate(input: AllocationInput, actorId: string) {
    return post(this.db(), 'ALLOCATION_CREATE', actorId, 'erp.write', input, async tx => {
      await allocate(tx, input.sourceId, input.items, day(businessDateAt(new Date())), actorId);
      await tx.businessAudit.create({data: {actorId, subjectId: input.sourceId, action: 'ALLOCATION_CREATE'}});
      return input.sourceId;
    }, readTransaction);
  }

  release(id: string, input: ReleaseInput, actorId: string) {
    return post(this.db(), 'ALLOCATION_RELEASE:' + id, actorId, 'erp.write', input, async tx => {
      const row = found(await tx.paymentAllocation.findUnique({where: {id}}));
      if (row.releasedOn) conflict('INVALID_STATE', 'This allocation has already been removed.');
      await release(tx, {id}, day(businessDateAt(new Date())), actorId, input.notes);
      await tx.businessAudit.create({data: {actorId, subjectId: row.sourceId, action: 'ALLOCATION_RELEASE'}});
      return row.sourceId;
    }, readTransaction);
  }

  /// Supplies the cost of damage that was posted without one. The damage, its
  /// date and the stock it moved stay as they are. A cost that was saved at
  /// posting is history and cannot be replaced this way.
  correctCost(id: string, input: CostCorrectionInput, actorId: string) {
    return post(this.db(), 'DAMAGE_COST_CORRECTION:' + id, actorId, 'erp.write', input, async tx => {
      const {kind, reversesId, lines: [line]} = await loadTransaction(tx, id);
      if (kind !== 'DAMAGE' || reversesId) conflict('INVALID_CORRECTION', 'Choose the original record of damaged stock.');
      if (line.unitCost) conflict('COST_RECORDED', 'The cost was saved when this was recorded. If the entry is wrong, reverse it and record it again.');
      const previousCost = line.costCorrections.at(-1)?.correctedCost ?? null;
      if (previousCost && moneyOf(previousCost) === parseMoney(input.unitCost)) conflict('SAME_COST', 'This is already the recorded cost.');
      await tx.costCorrection.create({data: {lineId: line.id, previousCost, correctedCost: input.unitCost, reason: input.notes, date: day(businessDateAt(new Date())), actorId}});
      await tx.businessAudit.create({data: {actorId, subjectId: id, action: 'DAMAGE_COST_CORRECTION'}});
      return id;
    }, readTransaction);
  }

  /// What a party still owes or is owed, document by document, beside the
  /// payments and credits not yet matched to any. Oldest first.
  async openItems(scope: Scope, id: string, q: OpenItemsQuery) {
    return this.db().$transaction(async tx => {
      const {name} = found(scope === 'customers' ? await tx.customer.findUnique({where: {id}}) : await tx.supplier.findUnique({where: {id}}));
      const end = '9999-12-31';
      const documents = Prisma.sql`SELECT * FROM (${documentsAt(end)}) d WHERE scope = ${scope} AND party_id = ${id}::uuid AND remaining > 0`;
      const credits = Prisma.sql`SELECT * FROM (${creditsAt(end)}) c WHERE scope = ${scope} AND party_id = ${id}::uuid AND remaining > 0`;
      const rows = await tx.$queryRaw<unknown[]>`SELECT kind, id, number, date::text, amount::text, remaining::text FROM (${q.side === 'documents' ? documents : credits}) rows
        ORDER BY date, number, id LIMIT ${q.pageSize} OFFSET ${paginationOffset(q).skip}`;
      const [sum] = await tx.$queryRaw<{documents: number; credits: number; owed: string; unallocated: string; balance: string}[]>`
        SELECT (SELECT count(*)::int FROM (${documents}) a) documents, (SELECT count(*)::int FROM (${credits}) b) credits,
          (SELECT coalesce(sum(remaining),0)::text FROM (${documents}) a) owed, (SELECT coalesce(sum(remaining),0)::text FROM (${credits}) b) unallocated,
          (SELECT coalesce(sum(amount),0)::text FROM party_entries WHERE ${scope === 'customers' ? Prisma.sql`customer_id` : Prisma.sql`supplier_id`} = ${id}::uuid) balance`;
      return {...paginated(rows, q, sum[q.side]), name, owed: sum.owed, unallocated: sum.unallocated, balance: sum.balance};
    }, {isolationLevel: 'RepeatableRead'});
  }

  receive(id: string, input: PostingInput, actorId: string) {
    return post(this.db(), 'PURCHASE_RECEIVE:' + id, actorId, 'erp.write', input, async tx => {
      if (parseMoney(input.paid) > moneyOf(found(await tx.businessTransaction.findUnique({where: {id}})).amount)) {
        conflict('OVERPAYMENT', 'Payment exceeds the bill balance.');
      }
      await receive(tx, id, input, actorId);
      return id;
    }, readTransaction);
  }

  reverse(id: string, input: ReversalInput, actorId: string) {
    return post(this.db(), 'BUSINESS_REVERSE:' + id, actorId, 'erp.write', input, async tx => {
      const original = await loadTransaction(tx, id);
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
      const standing = original.derived.filter(row => !row.reversesId && !row.reversal);
      if (standing.some(row => row.kind.endsWith('_REFUND'))) conflict('REFUNDS_EXIST', 'Reverse the refunds paid from this first.');
      if (standing.length) conflict('RETURNS_EXIST', 'Reverse the returns against this bill first.');
      if (original.settlements.some(row => !row.releasedOn)) conflict('ALLOCATIONS_EXIST', 'Remove the payments allocated to this first.');
      if ([...original.payments, ...original.derived].some(row => row.date > date) || original.settlements.some(row => row.releasedOn! > date)) {
        conflict('REVERSAL_DATE', 'The reversal date cannot precede a payment, return, refund or allocation of this record.');
      }
      // The money goes back, so nothing can stay settled by it.
      const released = await release(tx, {sourceId: id}, date, actorId, input.notes);
      if (released.length) await tx.businessAudit.create({data: {actorId, subjectId: id, action: 'ALLOCATION_RELEASE'}});
      const {kind, subtotal, discount, charges, amount, customerId, supplierId, employeeId, categoryId, incomingId,
        outgoingId, billId, partyName, reference, invoiceId, sourceId} = original;
      const party = customerId ? await tx.customer.findUnique({where: {id: customerId}}) : supplierId ? await tx.supplier.findUnique({where: {id: supplierId}}) : null;
      const result = await tx.businessTransaction.create({data: {
        kind, subtotal, discount, charges, amount, customerId, supplierId, employeeId, categoryId, incomingId,
        outgoingId, billId, partyName, reference, invoiceId, sourceId, issuedAs: await issuedAs(tx, party), date, notes: input.notes, actorId, reversesId: original.id,
        postedAt: new Date(), postedBy: actorId,
        lines: {create: original.lines.map(l => ({productId: l.productId, productName: l.productName, quantity: -l.quantity, rate: l.rate, total: l.total,
          // The recorded cost, so a loss is undone at the amount it was taken.
          unitCost: l.unitCost, saleLineId: l.saleLineId, purchaseLineId: l.purchaseLineId, discount: l.discount, charges: l.charges, damagedQuantity: l.damagedQuantity}))},
        supplies: {create: original.supplies.map(l => ({position: l.position, materialId: l.materialId, categoryId: l.categoryId, description: l.description,
          classification: l.classification, unit: l.unit, quantity: l.quantity.negated(), rate: l.rate, total: l.total, discount: l.discount, charges: l.charges,
          basis: l.basis, bookQuantity: l.bookQuantity, countedQuantity: l.countedQuantity, purchaseLineId: l.purchaseLineId}))},
      }});
      for (const item of original.supplies) {
        const quantity = -quantityOf(item.quantity);
        if (item.materialId && quantity) await moveMaterial(tx, {materialId: item.materialId, quantity, date, kind: 'REVERSAL', transactionId: result.id, actorId, notes: input.notes}, true);
      }
      for (const item of [...original.lines].sort((a, b) => a.productId.localeCompare(b.productId))) {
        // Units that came back damaged never entered stock, so none leave it.
        const quantity = item.damagedQuantity - item.quantity;
        if (quantity) await moveStock(tx, {productId: item.productId, quantity, date,
          kind: 'REVERSAL', transactionId: result.id, actorId, notes: input.notes}, true);
      }
      await checkAccount(tx, incomingId);
      return result.id;
    }, readTransaction);
  }

  /// The number printed on a voucher, as both clients write it. Party statements
  /// name it, so a customer can match a statement to the papers they hold.
  private static voucher(row: {kind: string; reference: string}) {
    const prefixes: Record<string, string> = {PURCHASE: 'BILL', CUSTOMER_PAYMENT: 'REC', SUPPLIER_PAYMENT: 'VCH',
      SALE_RETURN: 'SRN', PURCHASE_RETURN: 'PRN', CUSTOMER_REFUND: 'RFD', SUPPLIER_REFUND: 'RFD'};
    const number = row.reference.startsWith(row.kind + '-') && row.reference.slice(row.kind.length);
    return number ? {...row, reference: (prefixes[row.kind] ?? 'TXN') + number} : row;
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
      const data = await tx.$queryRaw<{kind: string; reference: string}[]>`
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
      return {...paginated(scope === 'accounts' ? data : data.map(ErpService.voucher), q, summary.total), name, balance: summary.balance, opening: summary.opening};
    }, {isolationLevel: 'RepeatableRead'});
  }
}
