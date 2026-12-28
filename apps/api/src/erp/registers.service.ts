import { Injectable } from '@nestjs/common';
import { z } from 'zod';
import { Prisma } from '../generated/prisma/client.js';
import { DatabaseService } from '../database/database.service.js';
import { paginated, paginationOffset, single, type Pagination } from '../common/pagination/pagination.js';
import { literalSearch } from '../masters/master.schemas.js';
import { conflict, day, found, lockPosting, post, requireActor, settingsDefault, type Tx } from './posting.js';
import { accountSchema, accountUpdate, employeeCreate, employeeUpdate, categoryCreate, categoryUpdate, type MasterQuery, text } from './erp.schemas.js';
import { hashPassword, assertNewPassword } from '../auth/password.js';

export const settingsSchema = z.strictObject({
  name: text(160).min(1), phone: text(40).default(''), address: text(300).default(''), email: z.union([z.literal(''),z.email().max(254)]).default(''),
  invoiceFooter: text(500).default(''), revision: z.number().int().min(0).max(2147483646),
});
const passwordField = z.string().refine(value => {try {assertNewPassword(value); return true;} catch {return false;}}, 'Use 15 to 128 characters.');
export const newUserSchema = z.strictObject({
  email: z.email().max(254).trim().toLowerCase(), displayName: text(100).min(1),
  password: passwordField,
  role: z.enum(['SUPER_ADMIN','OWNER']),
});
export const resetPasswordSchema = z.strictObject({password: passwordField});
export const userStatusSchema = z.strictObject({role: z.enum(['SUPER_ADMIN','OWNER']), isActive: z.boolean()});
export type Register = 'accounts' | 'employees' | 'expense-categories';
const userFields = {id: true, displayName: true, email: true, role: true, isActive: true, mustChangePassword: true, createdAt: true, updatedAt: true};
const registerWhere = (q: MasterQuery) => ({
  ...(q.status === 'all' ? {} : {isActive: q.status === 'active'}),
  ...(q.search ? {name: {contains: literalSearch(q.search), mode: 'insensitive' as const}} : {}),
});
const registerArgs = (q: MasterQuery) => ({where: registerWhere(q), orderBy: [{name: 'asc' as const}, {id: 'asc' as const}], ...paginationOffset(q)});

/// One account with its balance, exactly as the register lists it.
async function readAccount(tx: Pick<Tx, 'paymentAccount' | '$queryRaw'>, id: string) {
  const account = found(await tx.paymentAccount.findUnique({where: {id}}));
  const [{balance}] = await tx.$queryRaw<{balance: string}[]>`
    SELECT coalesce(sum(amount), 0)::text AS balance FROM account_entries WHERE account_id = ${id}::uuid`;
  return {...account, balance};
}

@Injectable()
export class RegistersService {
  constructor(private readonly database: DatabaseService) {}
  private db() {return this.database.requireClient();}

  async list(register: Register, q: MasterQuery) {
    return this.db().$transaction(async tx => {
      const args = registerArgs(q);
      if (register === 'accounts') {
        const data = await tx.paymentAccount.findMany(args);
        const ids = data.map(a => a.id);
        const balances = ids.length ? await tx.$queryRaw<{id: string; balance: string}[]>`
          SELECT account_id AS id, sum(amount)::text AS balance FROM account_entries WHERE account_id IN (${Prisma.join(ids.map(id => Prisma.sql`${id}::uuid`))})
          GROUP BY account_id` : [];
        const byId = new Map(balances.map(row => [row.id, row.balance]));
        return paginated(data.map(a => ({...a, balance: byId.get(a.id) ?? '0.00'})), q, await tx.paymentAccount.count({where: args.where}));
      }
      if (register === 'employees') return paginated(await tx.employee.findMany(args), q, await tx.employee.count({where: args.where}));
      return paginated(await tx.expenseCategory.findMany(args), q, await tx.expenseCategory.count({where: args.where}));
    }, {isolationLevel: 'RepeatableRead'});
  }

  async get(register: Register, id: string) {
    const db = this.db();
    if (register === 'accounts') return single(await readAccount(db, id));
    if (register === 'employees') return single(found(await db.employee.findUnique({where: {id}})));
    return single(found(await db.expenseCategory.findUnique({where: {id}})));
  }

  createAccount(input: z.output<typeof accountSchema>, actorId: string) {
    return post(this.db(), 'ACCOUNT_CREATE', actorId, 'erp.write', input, async tx => {
      const {requestId, openingDate, ...data} = input;
      const {id} = await tx.paymentAccount.create({data: {...data, openingDate: day(openingDate), actorId}});
      await tx.businessAudit.create({data: {actorId, subjectId: id, action: 'ACCOUNT_CREATE'}});
      return id;
    }, readAccount);
  }

  async createEmployee({requestId, ...input}: z.output<typeof employeeCreate>, actorId: string) {
    const create = async (tx: Tx) => {
      const row = await tx.employee.create({data: {...input, joiningDate: day(input.joiningDate)}});
      await tx.businessAudit.create({data: {actorId, subjectId: row.id, action: 'EMPLOYEE_CREATE'}});
      return row;
    };
    if (requestId) return post(this.db(), 'EMPLOYEE_CREATE', actorId, 'erp.write', {requestId, ...input},
      async tx => (await create(tx)).id, (tx, id) => tx.employee.findUniqueOrThrow({where: {id}}));
    return this.db().$transaction(async tx => {
      await requireActor(tx, actorId, 'erp.write');
      return single(await create(tx));
    });
  }

  async createCategory({requestId, ...input}: z.output<typeof categoryCreate>, actorId: string) {
    const create = async (tx: Tx) => {
      const row = await tx.expenseCategory.create({data: input});
      await tx.businessAudit.create({data: {actorId, subjectId: row.id, action: 'CATEGORY_CREATE'}});
      return row;
    };
    if (requestId) return post(this.db(), 'CATEGORY_CREATE', actorId, 'erp.write', {requestId, ...input},
      async tx => (await create(tx)).id, (tx, id) => tx.expenseCategory.findUniqueOrThrow({where: {id}}));
    return this.db().$transaction(async tx => {
      await requireActor(tx, actorId, 'erp.write');
      return single(await create(tx));
    });
  }

  async updateAccount(id: string, {revision, ...input}: z.output<typeof accountUpdate>, actorId: string) {
    return this.db().$transaction(async tx => {
      await lockPosting(tx);
      await requireActor(tx, actorId, 'erp.write');
      const result = await tx.paymentAccount.updateMany({where: {id, revision}, data: {...input, revision: {increment: 1}}});
      if (!result.count) conflict('STALE_RECORD', 'Reload the account before editing.');
      await tx.businessAudit.create({data: {actorId, subjectId: id, action: 'ACCOUNT_UPDATE'}});
      return single(await readAccount(tx, id));
    });
  }

  async updateEmployee(id: string, {revision, ...input}: z.output<typeof employeeUpdate>, actorId: string) {
    return this.db().$transaction(async tx => {
      await lockPosting(tx);
      await requireActor(tx, actorId, 'erp.write');
      const joiningDate = day(input.joiningDate);
      const earlierProduction = await tx.businessTransaction.findFirst({where: {employeeId: id, kind: 'PRODUCTION', date: {lt: joiningDate}}});
      if (earlierProduction) conflict('EMPLOYEE_DATE', 'Joining date cannot follow existing employee production.');
      const result = await tx.employee.updateMany({where: {id, revision}, data: {...input, joiningDate, revision: {increment: 1}}});
      if (!result.count) conflict('STALE_RECORD', 'Reload the employee before editing.');
      await tx.businessAudit.create({data: {actorId, subjectId: id, action: 'EMPLOYEE_UPDATE'}});
      return single(await tx.employee.findUniqueOrThrow({where: {id}}));
    });
  }

  async updateCategory(id: string, {revision, ...input}: z.output<typeof categoryUpdate>, actorId: string) {
    return this.db().$transaction(async tx => {
      await lockPosting(tx);
      await requireActor(tx, actorId, 'erp.write');
      const result = await tx.expenseCategory.updateMany({where: {id, revision}, data: {...input, revision: {increment: 1}}});
      if (!result.count) conflict('STALE_RECORD', 'Reload the category before editing.');
      await tx.businessAudit.create({data: {actorId, subjectId: id, action: 'CATEGORY_UPDATE'}});
      return single(await tx.expenseCategory.findUniqueOrThrow({where: {id}}));
    });
  }

  async settings() { return single(await this.db().businessSettings.findUnique({where: {id: 1}}) ?? settingsDefault); }
  async saveSettings({revision, ...input}: z.output<typeof settingsSchema>, actorId: string) {
    return this.db().$transaction(async tx => {
      await lockPosting(tx);
      await requireActor(tx, actorId, 'erp.write');
      const prior = await tx.businessSettings.findUnique({where: {id: 1}});
      if ((prior?.revision ?? 0) !== revision) conflict('STALE_RECORD', 'Reload settings before editing.');
      const row = prior ? await tx.businessSettings.update({where: {id: 1}, data: {...input, revision: {increment: 1}}})
        : await tx.businessSettings.create({data: {...input, id: 1}});
      await tx.businessAudit.create({data: {actorId, subjectId: '1', action: 'BUSINESS_SETTINGS_UPDATE'}});
      return single(row);
    });
  }

  async users(q: Pagination) {
    const db = this.db();
    const [rows, count] = await db.$transaction([db.appUser.findMany({select: userFields, orderBy: [{email: 'asc'},{id: 'asc'}], ...paginationOffset(q)}),
      db.appUser.count()], {isolationLevel: 'RepeatableRead'});
    return paginated(rows, q, count);
  }

  /// Which table an audit entry's subject lives in, inferred from the action.
  ///
  /// subjectId is a bare string shared by several different kinds of record, so
  /// there is nothing to join on directly. The action is what says where to
  /// look, and settings carry a fixed id rather than a row reference.
  private static readonly subjectKind: Record<string, 'user'|'employee'|'category'|'account'|'transaction'|'settings'|'product'|'customer'|'supplier'|'material'> = {
    USER_CREATE: 'user', USER_ACCESS_UPDATE: 'user', PASSWORD_CHANGE: 'user',
    USER_PASSWORD_RESET: 'user', USER_MFA_RESET: 'user', USER_RECOVERED_OFFLINE: 'user',
    SIGN_IN_WEB: 'user', SIGN_IN_PHONE: 'user', SIGN_OUT: 'user', SESSION_REVOKE: 'user',
    AUTHENTICATOR_ENROL: 'user', RECOVERY_CODES_CREATE: 'user', RECOVERY_CODE_USE: 'user',
    PRODUCT_CREATE: 'product', PRODUCT_UPDATE: 'product', PRODUCT_ACTIVATE: 'product', PRODUCT_DEACTIVATE: 'product',
    CUSTOMER_CREATE: 'customer', CUSTOMER_UPDATE: 'customer', CUSTOMER_ACTIVATE: 'customer', CUSTOMER_DEACTIVATE: 'customer', CUSTOMER_PRICE_SET: 'customer',
    SUPPLIER_CREATE: 'supplier', SUPPLIER_UPDATE: 'supplier', SUPPLIER_ACTIVATE: 'supplier', SUPPLIER_DEACTIVATE: 'supplier',
    MATERIAL_CREATE: 'material', MATERIAL_UPDATE: 'material', MATERIAL_ACTIVATE: 'material', MATERIAL_DEACTIVATE: 'material',
    EMPLOYEE_CREATE: 'employee', EMPLOYEE_UPDATE: 'employee',
    CATEGORY_CREATE: 'category', CATEGORY_UPDATE: 'category',
    ACCOUNT_CREATE: 'account', ACCOUNT_UPDATE: 'account',
    PURCHASE_DRAFT_CANCEL: 'transaction', ALLOCATION_CREATE: 'transaction', ALLOCATION_RELEASE: 'transaction', DAMAGE_COST_CORRECTION: 'transaction',
    BUSINESS_SETTINGS_UPDATE: 'settings',
  };

  /// Audit history with actor and subject resolved to names.
  ///
  /// A log of raw identifiers is not a log anyone can read. Names are resolved
  /// for the page actually being shown — at most a handful of lookups keyed by
  /// id — rather than denormalised onto the table, so renaming a record does
  /// not leave the history disagreeing with the record it describes. A null
  /// name means the row it referred to is gone, which the clients report
  /// rather than hide.
  async audit(q: Pagination) {
    const db = this.db();
    const [rows, count] = await db.$transaction([db.businessAudit.findMany({orderBy: [{createdAt: 'desc'},{id: 'desc'}], ...paginationOffset(q)}),
      db.businessAudit.count()], {isolationLevel: 'RepeatableRead'});

    // subjectId is VarChar(40) while every table it points at keys on uuid.
    // Comparing a non-uuid against a uuid column does not return nothing, it
    // raises invalid input syntax and fails the whole page, so only uuid-shaped
    // values are ever looked up. An id that fails this resolves to no name,
    // which is the same outcome as a deleted record.
    const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
    const by = (kind: string) => [...new Set(rows
      .filter(row => RegistersService.subjectKind[row.action] === kind)
      .map(row => row.subjectId)
      .filter(value => uuid.test(value)))];
    // Only the kinds actually on this page are queried. The connection pool
    // holds five, so firing one query per kind regardless would queue behind
    // itself for no benefit on a page that usually touches one or two.
    const lookup = async <T>(ids: string[], run: (ids: string[]) => Promise<T[]>) => ids.length ? run(ids) : [];
    const actorIds = [...new Set(rows.map(row => row.actorId))].filter(value => uuid.test(value));
    const [actors, users, employees, categories, accounts, transactions, products, customers, suppliers, materials] = await Promise.all([
      lookup(actorIds, ids => db.appUser.findMany({where: {id: {in: ids}}, select: {id: true, displayName: true}})),
      lookup(by('user'), ids => db.appUser.findMany({where: {id: {in: ids}}, select: {id: true, displayName: true}})),
      lookup(by('employee'), ids => db.employee.findMany({where: {id: {in: ids}}, select: {id: true, name: true}})),
      lookup(by('category'), ids => db.expenseCategory.findMany({where: {id: {in: ids}}, select: {id: true, name: true}})),
      lookup(by('account'), ids => db.paymentAccount.findMany({where: {id: {in: ids}}, select: {id: true, name: true}})),
      lookup(by('transaction'), ids => db.businessTransaction.findMany({where: {id: {in: ids}}, select: {id: true, number: true, kind: true}})),
      lookup(by('product'), ids => db.product.findMany({where: {id: {in: ids}}, select: {id: true, name: true}})),
      lookup(by('customer'), ids => db.customer.findMany({where: {id: {in: ids}}, select: {id: true, name: true}})),
      lookup(by('supplier'), ids => db.supplier.findMany({where: {id: {in: ids}}, select: {id: true, name: true}})),
      lookup(by('material'), ids => db.material.findMany({where: {id: {in: ids}}, select: {id: true, name: true}})),
    ]);
    const names = new Map<string, string>([
      ...users.map(row => [row.id, row.displayName] as const),
      ...employees.map(row => [row.id, row.name] as const),
      ...categories.map(row => [row.id, row.name] as const),
      ...[...accounts, ...products, ...customers, ...suppliers, ...materials].map(row => [row.id, row.name] as const),
      ...transactions.map(row => [row.id, `${row.kind} #${row.number}`] as const),
    ]);
    const actorNames = new Map(actors.map(row => [row.id, row.displayName]));

    return paginated(rows.map(row => ({
      ...row,
      actorName: actorNames.get(row.actorId) ?? null,
      subjectName: RegistersService.subjectKind[row.action] === 'settings'
        ? 'Business settings'
        : names.get(row.subjectId) ?? null,
    })), q, count);
  }

  async createUser({password, ...input}: z.output<typeof newUserSchema>, actorId: string) {
    const passwordHash = await hashPassword(password);
    return this.db().$transaction(async tx => {
      await lockPosting(tx);
      await this.authorise(tx, actorId);
      const row = await tx.appUser.create({data: {...input, passwordHash, mustChangePassword: true}, select: userFields});
      await tx.businessAudit.create({data: {actorId, subjectId: row.id, action: 'USER_CREATE'}});
      return single(row);
    });
  }

  /// Re-checks that the caller is still an active Super Admin inside the
  /// transaction, because a role can be revoked between the guard and the
  /// write. Shared by every administrative account change.
  private async authorise(tx: Tx, actorId: string, id?: string) {
    const actor = found(await tx.appUser.findUnique({where: {id: actorId}, select: userFields}));
    if (!actor.isActive || actor.role !== 'SUPER_ADMIN') conflict('ACCESS_CHANGED', 'Your administration access changed.');
    if (id) found(await tx.appUser.findUnique({where: {id}, select: userFields}));
  }

  /// Sets a temporary password for another account. It opens nothing but the
  /// change-password step, so it cannot become the permanent one unnoticed.
  ///
  /// Refused on your own account on purpose: changing your own password goes
  /// through Account security, which demands the current password *and* a
  /// current authenticator code. Allowing a self-reset here would let anyone
  /// holding a live session drop both of those requirements.
  async resetPassword(id: string, input: z.output<typeof resetPasswordSchema>, actorId: string) {
    if (id === actorId) conflict('SELF_CHANGE', 'Change your own password from Account security.');
    // Hashed before the transaction: Argon2id is deliberately slow and must
    // not run while holding the posting lock.
    const passwordHash = await hashPassword(input.password);
    return this.db().$transaction(async tx => {
      await lockPosting(tx);
      await this.authorise(tx, actorId, id);
      const row = await tx.appUser.update({where: {id}, data: {passwordHash, mustChangePassword: true}, select: userFields});
      await tx.authSession.deleteMany({where: {userId: id}});
      await tx.mfaChallenge.deleteMany({where: {userId: id}});
      await tx.businessAudit.create({data: {actorId, subjectId: id, action: 'USER_PASSWORD_RESET'}});
      return single(row);
    });
  }

  /// Clears another account's authenticator so it enrols again at next sign-in.
  ///
  /// The recovery codes go with it: they were issued against the secret being
  /// discarded, so leaving them would hand out working entry to an enrolment
  /// that no longer exists. Refused on your own account for the same reason as
  /// resetPassword — your own replacement path is a recovery code.
  async resetAuthenticator(id: string, actorId: string) {
    if (id === actorId) conflict('SELF_CHANGE', 'Replace your own authenticator from Account security using a recovery code.');
    return this.db().$transaction(async tx => {
      await lockPosting(tx);
      await this.authorise(tx, actorId, id);
      const row = await tx.appUser.update({where: {id}, data: {mfaSecret: null, mfaLastStep: null}, select: userFields});
      await tx.recoveryCode.deleteMany({where: {userId: id}});
      await tx.authSession.deleteMany({where: {userId: id}});
      await tx.mfaChallenge.deleteMany({where: {userId: id}});
      await tx.businessAudit.create({data: {actorId, subjectId: id, action: 'USER_MFA_RESET'}});
      return single(row);
    });
  }

  async userStatus(id: string, input: z.output<typeof userStatusSchema>, actorId: string) {
    if (id === actorId) conflict('SELF_CHANGE', 'Ask another Super Admin to change your role or status.');
    return this.db().$transaction(async tx => {
      await lockPosting(tx);
      await this.authorise(tx, actorId, id);
      const row = await tx.appUser.update({where: {id}, data: input, select: userFields});
      await tx.authSession.deleteMany({where: {userId: id}});
      await tx.mfaChallenge.deleteMany({where: {userId: id}});
      await tx.businessAudit.create({data: {actorId, subjectId: id, action: 'USER_ACCESS_UPDATE'}});
      return single(row);
    });
  }
}
