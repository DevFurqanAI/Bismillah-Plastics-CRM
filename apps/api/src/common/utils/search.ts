import { Prisma } from '../../generated/prisma/client.js';
import { literalSearch } from '../../masters/master.schemas.js';

const litres = '(?:l|ltr|lit|litres?|liters?)';
/// Records whose text holds every word searched for, in any order.
///
/// A capacity is read as one word however it is spaced or capitalised, so 5L,
/// "5 L" and 5l find the same cans. It must be the whole figure: 5L does not
/// find 15L or 0.5L. It is only compared with what is written on the record,
/// never with a stock quantity or a counting unit.
export function matches(haystack: Prisma.Sql, search: string): Prisma.Sql {
  const conditions: Prisma.Sql[] = [];
  const rest = search.replace(new RegExp(`(?<![\\d.])(\\d+(?:\\.\\d+)?)\\s*${litres}(?![a-z0-9])`, 'gi'), (_all, figure: string) => {
    const pattern = `(^|[^0-9.])${figure.replace('.', '\\.')}\\s*${litres}($|[^a-z0-9])`;
    conditions.push(Prisma.sql`${haystack} ~* ${pattern}`);
    return ' ';
  });
  for (const word of rest.split(/\s+/).filter(Boolean)) conditions.push(Prisma.sql`${haystack} ILIKE ${'%' + literalSearch(word) + '%'}`);
  return conditions.length ? Prisma.join(conditions, ' AND ') : Prisma.sql`true`;
}
/// What a product is called wherever only its name is shown, so that a pure and
/// a recycled can of the same name are never confused.
export function productLabel(product: {name: string; variant: 'PURE' | 'RECYCLED' | null}) {
  const word = product.variant === 'PURE' ? 'Pure' : product.variant === 'RECYCLED' ? 'Recycled' : '';
  return !word || new RegExp('\\b' + word + '\\b', 'i').test(product.name) ? product.name : `${product.name} (${word})`;
}
/// The same, in SQL, for a products table called p.
export const productLabelSql = Prisma.sql`CASE WHEN p.variant IS NULL OR p.name ~* ('\\m' || p.variant::text || '\\M') THEN p.name
  ELSE p.name || ' (' || initcap(p.variant::text) || ')' END`;
const productText = Prisma.sql`concat_ws(' ', p.name, p.size, p.notes, CASE p.variant WHEN 'PURE' THEN 'Pure dana' WHEN 'RECYCLED' THEN 'Recycled dana' END)`;
type Reader = Pick<Prisma.TransactionClient, '$queryRaw'>;
export async function productIds(db: Reader, search: string) {
  const rows = await db.$queryRaw<{id: string}[]>`SELECT id FROM products p WHERE ${matches(productText, search)}`;
  return rows.map(row => row.id);
}
/// The classification is searched as it is read: "recycled", "pure dana".
export const materialText = Prisma.sql`concat_ws(' ', m.name, m.notes, CASE m.classification
  WHEN 'PURE_DANA' THEN 'Pure dana' WHEN 'RECYCLED_DANA_PURCHASED' THEN 'Recycled dana purchased external' WHEN 'RECYCLED_DANA_INTERNAL' THEN 'Recycled dana internal own'
  WHEN 'SCRAP' THEN 'Scrap' WHEN 'COLOUR' THEN 'Colour' ELSE 'Other' END)`;
