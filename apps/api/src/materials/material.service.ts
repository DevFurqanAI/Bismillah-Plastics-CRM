import { Injectable } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client.js';
import { DatabaseService } from '../database/database.service.js';
import { ApiError } from '../common/http/api-error.js';
import { paginated, paginationOffset, single } from '../common/pagination/pagination.js';
import { parseQuantity } from '../common/utils/quantity.js';
import { materialText, matches } from '../common/utils/search.js';
import { lockedMaterial, moveMaterial } from '../erp/materials.js';
import { conflict, day, found, post, type Tx } from '../erp/posting.js';
import type { StatusInput } from '../masters/master.schemas.js';
import type { MovementQuery } from '../sales/sales.schemas.js';
import type { MaterialCreateInput, MaterialListQuery, MaterialOpeningInput, MaterialReportQuery, MaterialUpdateInput } from './material.schemas.js';

const audit = (tx: Tx, actorId: string, action: string, subjectId: string) => tx.businessAudit.create({data: {actorId, subjectId, action}});
export type ReportRow = {id: string; name: string; classification: string; unit: string; opening: string; purchased: string; returned: string; recycled: string;
  used: string; damaged: string; adjusted: string; closing: string};

@Injectable()
export class MaterialService {
  constructor(private readonly database: DatabaseService) {}
  private db() { return this.database.requireClient(); }

  async list(q: MaterialListQuery) {
    const where = Prisma.sql`${q.search ? matches(materialText, q.search) : Prisma.sql`true`}
      AND ${q.status === 'all' ? Prisma.sql`true` : Prisma.sql`m.is_active = ${q.status === 'active'}`}
      AND ${q.classification ? Prisma.sql`m.classification = ${q.classification}::"MaterialClass"` : Prisma.sql`true`}
      AND ${q.stock === 'low' ? Prisma.sql`m.quantity <= m.low_stock_threshold` : Prisma.sql`true`}`;
    const {skip, take} = paginationOffset(q);
    return this.db().$transaction(async tx => {
      const [{total}] = await tx.$queryRaw<{total: number}[]>`SELECT count(*)::int total FROM materials m WHERE ${where}`;
      const direction = q.direction === 'asc' ? Prisma.sql`ASC` : Prisma.sql`DESC`;
      const ids = (await tx.$queryRaw<{id: string}[]>`SELECT m.id FROM materials m WHERE ${where}
        ORDER BY ${q.sort === 'name' ? Prisma.sql`m.name` : Prisma.sql`m.updated_at`} ${direction}, m.id LIMIT ${take} OFFSET ${skip}`).map(row => row.id);
      const rows = new Map((await tx.material.findMany({where: {id: {in: ids}}})).map(row => [row.id, row]));
      return paginated(ids.map(id => rows.get(id)!), q, total);
    }, {isolationLevel: 'RepeatableRead'});
  }
  async get(id: string) { return single(found(await this.db().material.findUnique({where: {id}}))); }

  create(input: MaterialCreateInput, actorId: string) {
    const {requestId: _key, ...data} = input;
    return post(this.db(), 'MATERIAL_CREATE', actorId, 'products.write', input, async tx => {
      const row = await tx.material.create({data});
      await audit(tx, actorId, 'MATERIAL_CREATE', row.id);
      return row.id;
    }, (tx, id) => tx.material.findUniqueOrThrow({where: {id}}));
  }
  update(id: string, {revision, ...data}: MaterialUpdateInput, actorId: string) {
    return this.change(id, revision, actorId, 'MATERIAL_UPDATE', async (tx, current) => {
      // The quantities already recorded are in the old unit, and what was used
      // was used as the old class. Neither can be reinterpreted.
      if ((current.unit !== data.unit || current.classification !== data.classification)
        && (await tx.materialMovement.findFirst({where: {materialId: id}, select: {id: true}}) || await tx.supplyLine.findFirst({where: {materialId: id}, select: {id: true}}))) {
        conflict('MATERIAL_IN_USE', 'The unit and classification cannot change once the material has been used. Create another material instead.');
      }
      return data;
    });
  }
  status(id: string, input: StatusInput, actorId: string) {
    return this.change(id, input.revision, actorId, input.isActive ? 'MATERIAL_ACTIVATE' : 'MATERIAL_DEACTIVATE', async () => ({isActive: input.isActive}));
  }
  private async change(id: string, revision: number, actorId: string, action: string,
    data: (tx: Tx, current: Awaited<ReturnType<typeof lockedMaterial>>) => Promise<Prisma.MaterialUpdateInput>) {
    return single(await this.db().$transaction(async tx => {
      const current = await lockedMaterial(tx, id);
      if (current.revision !== revision) throw new ApiError('STALE_RECORD', 'This record has changed. Reload it before making another change.', 409);
      const row = await tx.material.update({where: {id}, data: {...await data(tx, current), revision: {increment: 1}, updatedAt: new Date()}});
      await audit(tx, actorId, action, id);
      return row;
    }));
  }

  opening(input: MaterialOpeningInput, actorId: string) {
    return post(this.db(), 'MATERIAL_OPENING', actorId, 'stock.write', input, async tx =>
      (await moveMaterial(tx, {...input, quantity: parseQuantity(input.quantity), date: day(input.date), actorId, kind: 'OPENING'})).id,
      (tx, id) => tx.materialMovement.findUniqueOrThrow({where: {id}}));
  }
  async movements(materialId: string, q: MovementQuery) {
    const db = this.db(), where = {materialId, date: {gte: q.from ? day(q.from) : undefined, lte: q.to ? day(q.to) : undefined}};
    const [rows, total] = await db.$transaction([
      db.materialMovement.findMany({where, orderBy: [{date: 'desc'}, {createdAt: 'desc'}, {id: 'desc'}], ...paginationOffset(q)}),
      db.materialMovement.count({where}),
    ], {isolationLevel: 'RepeatableRead'});
    const actors = await db.appUser.findMany({where: {id: {in: [...new Set(rows.map(row => row.actorId))]}}, select: {id: true, displayName: true}});
    const names = new Map(actors.map(row => [row.id, row.displayName]));
    return paginated(rows.map(row => ({...row, actorName: names.get(row.actorId) ?? null})), q, total);
  }

  /// What came in and went out of each material over a period, each in its own
  /// unit. A reversal counts against what it reverses, so the columns state
  /// what still stands and always add up to the closing quantity.
  async report(q: MaterialReportQuery) {
    const from = q.from ?? '0001-01-01', to = q.to ?? '9999-12-31', {skip, take} = paginationOffset(q);
    const where = Prisma.sql`${q.search ? matches(materialText, q.search) : Prisma.sql`true`}
      AND ${q.classification ? Prisma.sql`m.classification = ${q.classification}::"MaterialClass"` : Prisma.sql`true`}`;
    const total = (kinds: string[]) => Prisma.sql`coalesce(sum(v.quantity) FILTER (WHERE v.date >= ${from}::date AND v.kind IN (${Prisma.join(kinds)})),0)`;
    return this.db().$transaction(async tx => {
      const [{count}] = await tx.$queryRaw<{count: number}[]>`SELECT count(*)::int count FROM materials m WHERE ${where}`;
      const rows = await tx.$queryRaw<ReportRow[]>`
        WITH v AS (
          SELECT x.material_id, x.date, x.quantity, coalesce((SELECT o.kind FROM material_movements o JOIN business_transactions t ON t.reverses_id = o.transaction_id
            WHERE x.kind = 'REVERSAL' AND t.id = x.transaction_id AND o.material_id = x.material_id), x.kind) kind
          FROM material_movements x WHERE x.date <= ${to}::date
        )
        SELECT m.id, m.name, m.classification::text, m.unit::text,
          (coalesce(sum(v.quantity) FILTER (WHERE v.date < ${from}::date),0) + ${total(['OPENING'])})::text opening,
          ${total(['PURCHASE'])}::text purchased, (-${total(['PURCHASE_RETURN'])})::text returned, ${total(['RECYCLED'])}::text recycled,
          (-${total(['CONSUMPTION','SCRAP_USED'])})::text used, (-${total(['DAMAGE'])})::text damaged, ${total(['ADJUSTMENT','COUNT'])}::text adjusted,
          coalesce(sum(v.quantity),0)::text closing
        FROM materials m LEFT JOIN v ON v.material_id = m.id WHERE ${where}
        GROUP BY m.id ORDER BY m.classification, m.name, m.id LIMIT ${take} OFFSET ${skip}`;
      return paginated(rows, q, count);
    }, {isolationLevel: 'RepeatableRead'});
  }
}
