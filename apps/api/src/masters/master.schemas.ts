import { z } from 'zod';
import { paginationSchema } from '../common/pagination/pagination.js';
import { formatMoney, parseMoney } from '../common/utils/money.js';
const text = (max: number) => z.string().trim().max(max).refine(s => !/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f]/u.test(s));
const base = {
  name: text(160).min(1),
  notes: text(1000).default(''),
};
const price = z.string().regex(/^(?:0|[1-9][0-9]{0,11})(?:\.[0-9]{1,2})?$/)
  .transform(s => formatMoney(parseMoney(s)));
export const productSchema = z.strictObject({ ...base,
  size: text(80).default(''),
  // Left out, an existing product keeps the variant it has.
  variant: z.enum(['PURE','RECYCLED']).nullable().optional().describe('Made from pure or recycled dana. Each is its own product, with its own stock, prices and cost. Fixed once stock has moved under it.'),
  sellingPrice: price.default('0.00'),
  costPrice: price.nullable().default(null),
  lowStockThreshold: z.number().int().min(0).max(2147483647).nullable().default(null),
});
export const partySchema = z.strictObject({ ...base,
  contactName: text(120).default(''), phone: text(40).default(''),
  email: text(254).pipe(z.union([z.literal(''),z.email()])).default(''),
  address: text(300).default(''), city: text(100).default(''),
});
// Optional, so that clients from before it keep working. With it, a repeated
// create returns the first record instead of making a second.
const requestId = z.uuid().optional();
export const productCreateSchema = productSchema.extend({requestId});
export const partyCreateSchema = partySchema.extend({requestId});
const revision = z.number().int().min(1).max(2147483646);
export const productUpdateSchema = productSchema.extend({revision});
export const partyUpdateSchema = partySchema.extend({revision});
export const statusSchema = z.strictObject({revision,isActive:z.boolean()});
export const idSchema = z.uuid();
export const listSchema = paginationSchema.extend({
  search:text(100).default(''), status:z.enum(['all','active','inactive']).default('active'),
  sort:z.enum(['name','updatedAt']).default('name'), direction:z.enum(['asc','desc']).default('asc'),
});
/// NONE finds products nobody has classified yet.
export const variantFilter = z.enum(['PURE','RECYCLED','NONE']).optional();
export const productListSchema = listSchema.extend({variant: variantFilter});
export type ProductListQuery = z.output<typeof productListSchema>;
export type ListQuery = z.output<typeof listSchema>;
export type ProductInput = z.output<typeof productSchema>;
export type PartyInput = z.output<typeof partySchema>;
export type ProductCreateInput = z.output<typeof productCreateSchema>;
export type PartyCreateInput = z.output<typeof partyCreateSchema>;
export type StatusInput = z.output<typeof statusSchema>;
// Escape PostgreSQL LIKE wildcards so a literal search is always literal.
export function literalSearch(value:string) { return value.replace(/[\\%_]/g, c => '\\'+c); }
/// The number in a typed document reference: "INV-12", "bill-12" or "12".
export function documentNumber(search: string): number | undefined {
  const digits = /^(?:[a-z_]+-)?(\d{1,9})$/i.exec(search.trim())?.[1];
  return digits ? Number(digits) : undefined;
}
