import { z } from 'zod';
const positiveInteger = (max: number) => z.string().regex(/^[1-9][0-9]{0,6}$/).transform(Number).pipe(z.number().int().max(max));
export const paginationSchema = z.strictObject({
  page: positiveInteger(100000).optional().transform(value => value ?? 1),
  pageSize: positiveInteger(100).optional().transform(value => value ?? 20),
});
export type Pagination = z.output<typeof paginationSchema>;
export function paginationOffset({ page, pageSize }: Pagination) { return { skip: (page - 1) * pageSize, take: pageSize }; }
export function paginated<T>(data: T[], { page, pageSize }: Pagination, total: number) {
  if (!Number.isSafeInteger(total) || total < 0) throw new Error('Invalid total count');
  return { data, meta: { page, pageSize, total, totalPages: Math.ceil(total / pageSize) } };
}
export function single<T>(data: T) { return { data }; }
