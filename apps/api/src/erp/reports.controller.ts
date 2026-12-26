import { Controller, Get, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiCookieAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { z } from 'zod';
import { Prisma } from '../generated/prisma/client.js';
import { paginated, paginationOffset, paginationSchema } from '../common/pagination/pagination.js';
import { date, text } from './erp.schemas.js';
import { literalSearch } from '../masters/master.schemas.js';
import { RequireAccess } from '../auth/access.decorators.js';
import { SchemaPipe } from '../common/validation/schema.pipe.js';
import { ApiPage, ApiRecord, ApiStandardErrors, ApiZodQuery } from '../common/http/openapi.js';
import { DatabaseService } from '../database/database.service.js';
import { single } from '../common/pagination/pagination.js';
import { rangeSchema } from './erp.schemas.js';

type AmountRow = {label: string; amount: string};
const groupQuery = paginationSchema.extend({
  group: z.enum(['customer-sales','product-sales','supplier-purchases','product-production','employee-production','customer-balances','supplier-balances']),
  from: date.optional(), to: date.optional(), search: text(100).default(''), order: z.enum(['name','value']).default('value'),
}).refine(q => !q.from || !q.to || q.from <= q.to);

@ApiTags('Business reporting')
@ApiCookieAuth('session')
@ApiBearerAuth('bearer')
@ApiStandardErrors()
@Controller('erp/reports')
export class ReportsController {
  constructor(private readonly database: DatabaseService) {}

  @Get('summary') @RequireAccess({permissions: ['erp.read']})
  @ApiOperation({summary: 'Dashboard summary: P&L, receivables/payables, cash/bank, stock valuation, low stock, trend and expense breakdown for a date range'})
  @ApiZodQuery(rangeSchema)
  @ApiRecord('Summary figures as exact decimal strings. `cogs`, `gross` and `net` are null when any sold line lacks a recorded unit cost, and stock `valuation` is null when an in-stock product has no cost price.')
  summary(@Query(new SchemaPipe(rangeSchema)) q: z.output<typeof rangeSchema>) {
    const start = q.from ?? '0001-01-01';
    const end = q.to ?? '9999-12-31';
    return this.database.requireClient().$transaction(async tx => {
      const [financial] = await tx.$queryRaw<{
        sales: string; returns: string; discounts: string; purchases: string; expenses: string;
        cogs: string | null; gross: string | null; net: string | null;
      }[]>`
        WITH events AS (
          SELECT id, CASE WHEN reverses_id IS NULL THEN 1 ELSE -1 END AS sign, total, discount FROM sale_invoices
          WHERE state = 'POSTED' AND date BETWEEN ${start}::date AND ${end}::date
        ), sales AS (
          SELECT coalesce(sum(total*sign),0) sales,
            coalesce(sum(total) FILTER (WHERE sign = -1),0) returns,
            coalesce(sum(discount*sign),0) discounts FROM events
        ), costs AS (
          SELECT CASE WHEN count(*) FILTER (WHERE l.unit_cost IS NULL) = 0
            THEN coalesce(sum(l.quantity*l.unit_cost),0) END AS cogs
          FROM events e JOIN sale_lines l ON l.invoice_id = e.id
        ), spend AS (
          SELECT coalesce(sum(amount * CASE WHEN reverses_id IS NULL THEN 1 ELSE -1 END) FILTER (WHERE kind = 'PURCHASE'),0) purchases,
            coalesce(sum(amount * CASE WHEN reverses_id IS NULL THEN 1 ELSE -1 END) FILTER (WHERE kind = 'EXPENSE'),0) expenses
          FROM business_transactions WHERE state = 'POSTED' AND date BETWEEN ${start}::date AND ${end}::date
        )
        SELECT sales::text, returns::text, discounts::text, purchases::text, expenses::text, cogs::text,
          (sales-cogs)::text gross, (sales-cogs-expenses)::text net FROM sales, costs, spend`;
      const [positions] = await tx.$queryRaw<{
        receivable: string; payable: string; customerCredits: string; supplierAdvances: string;
        cash: string; bank: string; invoiceCount: number; billCount: number;
      }[]>`
        WITH parties AS (
          SELECT customer_id,supplier_id,sum(amount) balance FROM party_entries GROUP BY customer_id,supplier_id
        ), accounts AS (
          SELECT coalesce(sum(e.amount) FILTER (WHERE p.kind='CASH'),0)::text cash,
            coalesce(sum(e.amount) FILTER (WHERE p.kind='BANK'),0)::text bank
          FROM account_entries e JOIN payment_accounts p ON p.id=e.account_id
        )
        SELECT coalesce(sum(balance) FILTER (WHERE customer_id IS NOT NULL AND balance > 0),0)::text receivable,
          coalesce(sum(balance) FILTER (WHERE supplier_id IS NOT NULL AND balance > 0),0)::text payable,
          coalesce(-sum(balance) FILTER (WHERE customer_id IS NOT NULL AND balance < 0),0)::text "customerCredits",
          coalesce(-sum(balance) FILTER (WHERE supplier_id IS NOT NULL AND balance < 0),0)::text "supplierAdvances",
          (SELECT count(*)::int FROM sale_invoices WHERE state = 'POSTED' AND received < total) "invoiceCount",
          (SELECT count(*)::int FROM business_transactions b WHERE b.kind = 'PURCHASE' AND b.state = 'POSTED' AND b.reverses_id IS NULL
            AND NOT EXISTS (SELECT 1 FROM business_transactions r WHERE r.reverses_id=b.id)
            AND b.amount > coalesce((SELECT sum(p.amount * CASE WHEN p.reverses_id IS NULL THEN 1 ELSE -1 END)
              FROM business_transactions p WHERE p.bill_id=b.id),0)) "billCount",
          (SELECT cash FROM accounts) cash, (SELECT bank FROM accounts) bank FROM parties`;
      const [stock] = await tx.$queryRaw<{quantity: string; tracked: number; low: number; valuation: string | null}[]>`
        SELECT coalesce(sum(s.quantity),0)::text quantity, count(*)::int tracked,
          count(*) FILTER (WHERE p.is_active AND p.low_stock_threshold IS NOT NULL AND coalesce(s.quantity,0) <= p.low_stock_threshold)::int low,
          CASE WHEN count(*) FILTER (WHERE s.quantity > 0 AND p.cost_price IS NULL)=0
            THEN coalesce(sum(s.quantity*p.cost_price),0)::text END valuation
        FROM products p LEFT JOIN finished_stock s ON s.product_id=p.id WHERE p.is_active OR s.quantity>0`;
      const lowStock = await tx.$queryRaw<{id: string; name: string; quantity: number; threshold: number}[]>`
        SELECT p.id,p.name,coalesce(s.quantity,0) quantity,p.low_stock_threshold threshold
          FROM products p LEFT JOIN finished_stock s ON s.product_id=p.id
          WHERE p.is_active AND coalesce(s.quantity,0) <= p.low_stock_threshold
          ORDER BY coalesce(s.quantity,0),p.name,p.id LIMIT 20`;
      const trend = await tx.$queryRaw<{date: string; sales: string; purchases: string; expenses: string; production: string}[]>`
        WITH activity AS (
          SELECT date, amount sales, 0::numeric purchases, 0::numeric expenses, 0::bigint production FROM party_entries WHERE kind = 'INVOICE'
          UNION ALL SELECT date, 0, CASE WHEN kind='PURCHASE' THEN amount * CASE WHEN reverses_id IS NULL THEN 1 ELSE -1 END ELSE 0 END,
            CASE WHEN kind='EXPENSE' THEN amount * CASE WHEN reverses_id IS NULL THEN 1 ELSE -1 END ELSE 0 END, 0
            FROM business_transactions WHERE state='POSTED' AND kind IN ('PURCHASE','EXPENSE')
          UNION ALL SELECT t.date, 0, 0, 0, l.quantity FROM business_transactions t JOIN business_lines l ON l.transaction_id=t.id
            WHERE t.state='POSTED' AND t.kind='PRODUCTION'
        )
        SELECT date::text, sum(sales)::text sales, sum(purchases)::text purchases, sum(expenses)::text expenses, sum(production)::text production
          FROM activity WHERE date BETWEEN ${start}::date AND ${end}::date GROUP BY date ORDER BY date`;
      const expenses = await tx.$queryRaw<AmountRow[]>`
        SELECT c.name label, sum(t.amount * CASE WHEN t.reverses_id IS NULL THEN 1 ELSE -1 END)::text amount
        FROM business_transactions t JOIN expense_categories c ON c.id=t.category_id WHERE t.kind='EXPENSE' AND t.state='POSTED'
          AND t.date BETWEEN ${start}::date AND ${end}::date GROUP BY c.id,c.name ORDER BY sum(t.amount) DESC,c.name`;
      const cashFlow = await tx.$queryRaw<AmountRow[]>`
        SELECT kind label, sum(amount)::text amount FROM account_entries
          WHERE kind NOT IN ('TRANSFER','OPENING') AND date BETWEEN ${start}::date AND ${end}::date
          GROUP BY kind ORDER BY kind`;
      return single({financial, positions, stock, lowStock, trend, expenses, cashFlow});
    }, {isolationLevel: 'RepeatableRead'});
  }
  @Get('breakdown') @RequireAccess({permissions: ['erp.read']})
  @ApiOperation({summary: 'Grouped report breakdown (sales/purchases/production by customer, supplier, product or employee; party balances)'})
  @ApiPage('A page of `{ id, name, amount }` rows for the requested grouping.')
  @ApiZodQuery(groupQuery)
  breakdown(@Query(new SchemaPipe(groupQuery)) q: z.output<typeof groupQuery>) {
    const start = q.from ?? '0001-01-01';
    const end = q.to ?? '9999-12-31';
    const party = q.group === 'customer-balances' || q.group === 'supplier-balances';
    const production = q.group === 'product-production' || q.group === 'employee-production';
    const source = party
      ? q.group === 'customer-balances'
        ? Prisma.sql`SELECT c.id,c.name,e.amount value FROM party_entries e JOIN customers c ON c.id=e.customer_id WHERE e.date <= ${end}::date`
        : Prisma.sql`SELECT s.id,s.name,e.amount value FROM party_entries e JOIN suppliers s ON s.id=e.supplier_id WHERE e.date <= ${end}::date`
      : production
        ? q.group === 'product-production'
          ? Prisma.sql`SELECT p.id,p.name,l.quantity value FROM business_lines l JOIN products p ON p.id=l.product_id
              JOIN business_transactions t ON t.id=l.transaction_id WHERE t.state='POSTED' AND t.kind='PRODUCTION' AND t.date BETWEEN ${start}::date AND ${end}::date`
          : Prisma.sql`SELECT e.id,e.name,l.quantity value FROM business_lines l JOIN business_transactions t ON t.id=l.transaction_id
              JOIN employees e ON e.id=t.employee_id WHERE t.state='POSTED' AND t.kind='PRODUCTION' AND t.date BETWEEN ${start}::date AND ${end}::date`
        : q.group === 'supplier-purchases'
          ? Prisma.sql`SELECT s.id,s.name,e.amount value FROM party_entries e JOIN suppliers s ON s.id=e.supplier_id
              WHERE e.kind='PURCHASE' AND e.date BETWEEN ${start}::date AND ${end}::date`
          : q.group === 'customer-sales'
            ? Prisma.sql`SELECT c.id,c.name,e.amount value FROM party_entries e JOIN customers c ON c.id=e.customer_id
                WHERE e.kind = 'INVOICE' AND e.date BETWEEN ${start}::date AND ${end}::date`
            : Prisma.sql`SELECT p.id,p.name,l.total * CASE WHEN e.amount < 0 THEN -1 ELSE 1 END value
                FROM party_entries e JOIN sale_lines l ON l.invoice_id=e.id JOIN products p ON p.id=l.product_id
                WHERE e.kind = 'INVOICE' AND e.date BETWEEN ${start}::date AND ${end}::date`;
    const filtered = Prisma.sql`SELECT id,name,sum(value) value FROM (${source}) entries
      WHERE name ILIKE ${'%' + literalSearch(q.search) + '%'} GROUP BY id,name`;
    const order = q.order === 'name' ? Prisma.sql`name,id` : Prisma.sql`value DESC,name,id`;
    return this.database.requireClient().$transaction(async tx => {
      const rows = await tx.$queryRaw`SELECT id,name,value::text AS amount FROM (${filtered}) totals ORDER BY ${order}
        LIMIT ${q.pageSize} OFFSET ${paginationOffset(q).skip}`;
      const [meta] = await tx.$queryRaw<{n:number}[]>`SELECT count(*)::int n FROM (${filtered}) totals`;
      return paginated(rows as unknown[], q, meta.n);
    }, {isolationLevel: 'RepeatableRead'});
  }

}
