import { z } from 'zod';
import { paginationSchema } from '../common/pagination/pagination.js';
import { date, exactQuantity, id, materialQuantity, text } from '../erp/erp.schemas.js';
import { statusSchema } from '../masters/master.schemas.js';

export const classification = z.enum(['PURE_DANA','RECYCLED_DANA_PURCHASED','RECYCLED_DANA_INTERNAL','SCRAP','COLOUR','OTHER']);
export const unit = z.enum(['KG','G','L','PIECE','BAG','ROLL']);
const fields = {
  name: text(160).min(1), classification, unit, notes: text(1000).default(''),
  lowStockThreshold: exactQuantity.nullable().default(null),
};
export const materialCreateSchema = z.strictObject({requestId: id, ...fields});
export const materialUpdateSchema = z.strictObject({...fields, revision: z.number().int().min(1).max(2147483646)});
export const materialOpeningSchema = z.strictObject({requestId: id, materialId: id, quantity: materialQuantity, date, notes: text(500).default('')});
export const materialListSchema = paginationSchema.extend({
  search: text(100).default(''), status: z.enum(['all','active','inactive']).default('active'),
  classification: classification.optional(), stock: z.enum(['all','low']).default('all'),
  sort: z.enum(['name','updatedAt']).default('name'), direction: z.enum(['asc','desc']).default('asc'),
});
const ordered = (q: {from?: string; to?: string}) => !q.from || !q.to || q.from <= q.to;
export const materialReportSchema = paginationSchema.extend({
  from: date.optional(), to: date.optional(), search: text(100).default(''), classification: classification.optional(),
}).refine(ordered);
export { statusSchema };
export type MaterialCreateInput = z.output<typeof materialCreateSchema>;
export type MaterialUpdateInput = z.output<typeof materialUpdateSchema>;
export type MaterialOpeningInput = z.output<typeof materialOpeningSchema>;
export type MaterialListQuery = z.output<typeof materialListSchema>;
export type MaterialReportQuery = z.output<typeof materialReportSchema>;
