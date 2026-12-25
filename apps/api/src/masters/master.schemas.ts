import { z } from 'zod';
import { paginationSchema } from '../common/pagination/pagination.js';
import { formatMoney, parseMoney } from '../common/utils/money.js';
const text = (max: number) => z.string().trim().max(max).refine(s => !/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f]/u.test(s));
const base = {
  code: text(40).transform(s => s.toUpperCase()).pipe(z.string().regex(/^[A-Z0-9][A-Z0-9_-]{0,39}$/)),
  name: text(160).min(1),
  notes: text(1000).default(''),
};
export const productSchema = z.strictObject({ ...base,
  material: z.enum(['HDPE','PET']),
  cansPerBundle: z.number().int().min(1).max(1000000),
  pieceworkRate: z.string().regex(/^(?:0|[1-9][0-9]{0,11})(?:\.[0-9]{1,2})?$/).transform(s => formatMoney(parseMoney(s))),
});
export const partySchema = z.strictObject({ ...base,
  contactName: text(120).default(''), phone: text(40).default(''),
  email: text(254).pipe(z.union([z.literal(''),z.email()])).default(''),
  address: text(300).default(''), city: text(100).default(''),
});
const revision = z.number().int().min(1).max(2147483646);
export const productUpdateSchema = productSchema.extend({revision});
export const partyUpdateSchema = partySchema.extend({revision});
export const statusSchema = z.strictObject({revision,isActive:z.boolean()});
export const idSchema = z.uuid();
export const listSchema = paginationSchema.extend({
  search:text(100).default(''), status:z.enum(['all','active','inactive']).default('active'),
  sort:z.enum(['name','code','updatedAt']).default('name'), direction:z.enum(['asc','desc']).default('asc'),
});
export type ListQuery = z.output<typeof listSchema>;
export type ProductInput = z.output<typeof productSchema>;
export type PartyInput = z.output<typeof partySchema>;
export type StatusInput = z.output<typeof statusSchema>;
// Escape PostgreSQL LIKE wildcards so a literal search is always literal.
export function literalSearch(value:string) { return value.replace(/[\\%_]/g, c => '\\'+c); }
