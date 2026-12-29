import { Controller, Get, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiCookieAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { z } from 'zod';
import { Prisma } from '../generated/prisma/client.js';
import { paginated, paginationOffset, paginationSchema } from '../common/pagination/pagination.js';
import { date, text } from './erp.schemas.js';
import { literalSearch, variantFilter } from '../masters/master.schemas.js';
import { productIds, productLabelSql } from '../common/utils/search.js';
import { RequireAccess } from '../auth/access.decorators.js';
import { SchemaPipe } from '../common/validation/schema.pipe.js';
import { ApiPage, ApiRecord, ApiStandardErrors, ApiZodQuery } from '../common/http/openapi.js';
import * as contract from '../common/http/contract.js';
import { DatabaseService } from '../database/database.service.js';
import { single } from '../common/pagination/pagination.js';
import { rangeSchema } from './erp.schemas.js';
import { creditsAt, documentsAt } from './settlement.js';
import { businessDateAt } from '../common/utils/business-date.js';

type AmountRow = {label: string; amount: string};
const groupQuery = paginationSchema.extend({
  group: z.enum(['customer-sales','product-sales','supplier-purchases','product-production','employee-production','customer-balances','supplier-balances']),
  from: date.optional(), to: date.optional(), search: text(100).default(''), order: z.enum(['name','value']).default('value'),
  variant: variantFilter.describe('For the product groupings only: pure, recycled or unclassified products.'),
}).refine(q => !q.from || !q.to || q.from <= q.to)
  .refine(q => !q.variant || q.group.startsWith('product-'), {path: ['variant'], message: 'Only product reports can be filtered by variant.'});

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
  @ApiRecord('Summary figures as exact decimal strings. `financial`, `trend`, `series`, `expenses` and `cashFlow` cover the selected period. `positions`, `stock` and `lowStock` are balances at the close of `asOf`. `cogs`, `gross` and `net` are estimates from the standard cost recorded on each sale, and null when any sold line lacks one. `inventoryLoss` is stock written off at the cost recorded when it was damaged. `valuation` prices the stock at today’s standard cost and is null when an in-stock product has none.', contract.summary)
  summary(@Query(new SchemaPipe(rangeSchema)) q: z.output<typeof rangeSchema>) {
    const start = q.from ?? '0001-01-01';
    const today = businessDateAt(new Date());
    // Balances and stock are stated as at the close of this day. Nothing can be
    // dated later than today, so without `to` that is simply now.
    const end = q.to ?? today;
    return this.database.requireClient().$transaction(async tx => {
      const [financial] = await tx.$queryRaw<{
        sales: string; returns: string; discounts: string; purchases: string; expenses: string; billedExpenses: string;
        cogs: string | null; gross: string | null; net: string | null; inventoryLoss: string | null; inventoryLossKnown: string; uncostedLosses: number;
      }[]>`
        WITH events AS (
          SELECT id, CASE WHEN reverses_id IS NULL THEN 1 ELSE -1 END AS sign, total, discount FROM sale_invoices
          WHERE state = 'POSTED' AND date BETWEEN ${start}::date AND ${end}::date
        ), entries AS (
          SELECT *, CASE WHEN reverses_id IS NULL THEN 1 ELSE -1 END AS sign FROM business_transactions
          WHERE state = 'POSTED' AND date BETWEEN ${start}::date AND ${end}::date
        ), reductions AS (
          SELECT coalesce(sum(amount*sign),0) amount, coalesce(sum(discount*sign),0) discounts FROM entries WHERE kind = 'SALE_RETURN'
        ), sales AS (
          SELECT coalesce(sum(total*sign),0) - (SELECT amount FROM reductions) sales,
            coalesce(sum(total) FILTER (WHERE sign = -1),0) + (SELECT amount FROM reductions) returns,
            coalesce(sum(discount*sign),0) - (SELECT discounts FROM reductions) discounts FROM events
        ), sold AS (
          -- Net units per original sale line. A line without a cost only makes
          -- the total unknown if some of it stayed sold in this period.
          SELECT root, product_id, sum(quantity) quantity, sum(quantity*unit_cost) cost, bool_or(unit_cost IS NULL) uncosted FROM (
            SELECT coalesce(i.reverses_id, i.id) root, l.product_id, l.quantity::bigint quantity, l.unit_cost FROM events e JOIN sale_invoices i ON i.id = e.id JOIN sale_lines l ON l.invoice_id = e.id
            UNION ALL SELECT t.invoice_id, l.product_id, -l.quantity::bigint, l.unit_cost FROM entries t JOIN business_lines l ON l.transaction_id = t.id WHERE t.kind = 'SALE_RETURN'
          ) units GROUP BY root, product_id
        ), costs AS (
          SELECT CASE WHEN count(*) FILTER (WHERE uncosted AND quantity <> 0) = 0 THEN coalesce(sum(cost),0) END AS cogs FROM sold
        ), lost AS (
          SELECT root, product_id, sum(quantity) quantity, sum(quantity*unit_cost) cost, bool_or(unit_cost IS NULL) uncosted FROM (
            -- A reversal takes back what its original counts, corrected or not.
            SELECT coalesce(t.reverses_id, t.id) root, l.product_id, CASE WHEN t.kind = 'DAMAGE' THEN coalesce(l.unit_cost, (SELECT c.corrected_cost FROM cost_corrections c
                JOIN business_lines o ON o.id = c.line_id WHERE o.transaction_id = coalesce(t.reverses_id, t.id) ORDER BY c.number DESC LIMIT 1)) ELSE l.unit_cost END unit_cost,
              CASE WHEN t.kind = 'DAMAGE' THEN -l.quantity::bigint ELSE l.damaged_quantity::bigint * t.sign END quantity
            FROM entries t JOIN business_lines l ON l.transaction_id = t.id WHERE t.kind IN ('DAMAGE','SALE_RETURN')
          ) units GROUP BY root, product_id HAVING sum(quantity) <> 0
        ), losses AS (
          SELECT coalesce(sum(cost),0) known, count(*) FILTER (WHERE uncosted)::int uncosted FROM lost
        ), billed AS (
          -- Services and unstocked supplies on supplier bills. Materials are never
          -- an expense: they reach the result through the standard cost of sales.
          SELECT coalesce(sum((l.total-l.discount+l.charges)*t.sign),0) amount FROM entries t JOIN supply_lines l ON l.transaction_id = t.id
          WHERE t.kind = 'PURCHASE' AND l.category_id IS NOT NULL
        ), spend AS (
          SELECT coalesce(sum(amount * CASE WHEN kind = 'PURCHASE_RETURN' THEN -sign ELSE sign END) FILTER (WHERE kind IN ('PURCHASE','PURCHASE_RETURN')),0) purchases,
            coalesce(sum(amount*sign) FILTER (WHERE kind = 'EXPENSE'),0) + (SELECT amount FROM billed) expenses, (SELECT amount FROM billed) billed FROM entries
        )
        SELECT sales::text, returns::text, discounts::text, purchases::text, expenses::text, billed::text "billedExpenses", cogs::text,
          (sales-cogs)::text gross, CASE WHEN uncosted = 0 THEN (sales-cogs-known-expenses)::text END net,
          CASE WHEN uncosted = 0 THEN known::text END "inventoryLoss", known::text "inventoryLossKnown", uncosted "uncostedLosses" FROM sales, costs, losses, spend`;
      const [positions] = await tx.$queryRaw<{
        receivable: string; payable: string; customerCredits: string; supplierAdvances: string;
        cash: string; bank: string; invoiceCount: number; billCount: number;
        invoiceOutstanding: string; billOutstanding: string; customerOpening: string; supplierOpening: string; customerUnallocated: string; supplierUnallocated: string;
      }[]>`
        WITH parties AS (
          SELECT customer_id,supplier_id,sum(amount) balance FROM party_entries WHERE date <= ${end}::date GROUP BY customer_id,supplier_id
        ), accounts AS (
          SELECT coalesce(sum(e.amount) FILTER (WHERE p.kind='CASH'),0)::text cash,
            coalesce(sum(e.amount) FILTER (WHERE p.kind='BANK'),0)::text bank
          FROM account_entries e JOIN payment_accounts p ON p.id=e.account_id WHERE e.date <= ${end}::date
        ), documents AS (
          SELECT count(*) FILTER (WHERE kind = 'INVOICE' AND remaining > 0)::int "invoiceCount", count(*) FILTER (WHERE kind = 'PURCHASE' AND remaining > 0)::int "billCount",
            coalesce(sum(remaining) FILTER (WHERE kind = 'INVOICE'),0)::text "invoiceOutstanding", coalesce(sum(remaining) FILTER (WHERE kind = 'PURCHASE'),0)::text "billOutstanding",
            coalesce(sum(remaining) FILTER (WHERE kind = 'CUSTOMER_OPENING'),0)::text "customerOpening", coalesce(sum(remaining) FILTER (WHERE kind = 'SUPPLIER_OPENING'),0)::text "supplierOpening"
          FROM (${documentsAt(end)}) d
        ), credits AS (
          SELECT coalesce(sum(remaining) FILTER (WHERE scope = 'customers'),0)::text "customerUnallocated",
            coalesce(sum(remaining) FILTER (WHERE scope = 'suppliers'),0)::text "supplierUnallocated" FROM (${creditsAt(end)}) c
        ), balances AS (
        SELECT coalesce(sum(balance) FILTER (WHERE customer_id IS NOT NULL AND balance > 0),0)::text receivable,
          coalesce(sum(balance) FILTER (WHERE supplier_id IS NOT NULL AND balance > 0),0)::text payable,
          coalesce(-sum(balance) FILTER (WHERE customer_id IS NOT NULL AND balance < 0),0)::text "customerCredits",
          coalesce(-sum(balance) FILTER (WHERE supplier_id IS NOT NULL AND balance < 0),0)::text "supplierAdvances" FROM parties
        )
        SELECT * FROM balances, documents, credits, accounts`;
      // The running total answers for today; an earlier day is rebuilt from the
      // movements, counting pre-cutover rows in units.
      const levels = end >= today
        ? Prisma.sql`SELECT product_id, quantity::bigint quantity FROM finished_stock`
        : Prisma.sql`SELECT product_id, sum(quantity::bigint * coalesce(cans_per_bundle,1))::bigint quantity FROM stock_movements
            WHERE date <= ${end}::date GROUP BY product_id`;
      const [stock] = await tx.$queryRaw<{quantity: string; tracked: number; low: number; valuation: string | null}[]>`
        SELECT coalesce(sum(s.quantity),0)::text quantity, count(*)::int tracked,
          count(*) FILTER (WHERE p.is_active AND p.low_stock_threshold IS NOT NULL AND coalesce(s.quantity,0) <= p.low_stock_threshold)::int low,
          CASE WHEN count(*) FILTER (WHERE s.quantity > 0 AND p.cost_price IS NULL)=0
            THEN coalesce(sum(s.quantity*p.cost_price),0)::text END valuation
        FROM products p LEFT JOIN (${levels}) s ON s.product_id=p.id WHERE p.is_active OR s.quantity>0`;
      const lowStock = await tx.$queryRaw<{id: string; name: string; quantity: number; threshold: number}[]>`
        SELECT p.id,${productLabelSql} AS name,coalesce(s.quantity,0)::int quantity,p.low_stock_threshold threshold
          FROM products p LEFT JOIN (${levels}) s ON s.product_id=p.id
          WHERE p.is_active AND coalesce(s.quantity,0) <= p.low_stock_threshold
          ORDER BY coalesce(s.quantity,0),p.name,p.id LIMIT 20`;
      const trend = await tx.$queryRaw<{date: string; sales: string; purchases: string; expenses: string; production: string}[]>`
        WITH activity AS (
          SELECT date, amount sales, 0::numeric purchases, 0::numeric expenses, 0::bigint production FROM party_entries WHERE kind IN ('INVOICE','SALE_RETURN')
          UNION ALL SELECT date, 0, CASE WHEN kind IN ('PURCHASE','PURCHASE_RETURN') THEN amount * CASE WHEN (kind = 'PURCHASE') = (reverses_id IS NULL) THEN 1 ELSE -1 END ELSE 0 END,
            CASE WHEN kind='EXPENSE' THEN amount * CASE WHEN reverses_id IS NULL THEN 1 ELSE -1 END ELSE 0 END, 0
            FROM business_transactions WHERE state='POSTED' AND kind IN ('PURCHASE','PURCHASE_RETURN','EXPENSE')
          UNION ALL SELECT t.date, 0, 0, (l.total-l.discount+l.charges) * CASE WHEN t.reverses_id IS NULL THEN 1 ELSE -1 END, 0 FROM business_transactions t JOIN supply_lines l ON l.transaction_id=t.id
            WHERE t.state='POSTED' AND t.kind='PURCHASE' AND l.category_id IS NOT NULL
          UNION ALL SELECT t.date, 0, 0, 0, l.quantity FROM business_transactions t JOIN business_lines l ON l.transaction_id=t.id
            WHERE t.state='POSTED' AND t.kind='PRODUCTION'
        )
        SELECT date::text, sum(sales)::text sales, sum(purchases)::text purchases, sum(expenses)::text expenses, sum(production)::text production
          FROM activity WHERE date BETWEEN ${start}::date AND ${end}::date GROUP BY date ORDER BY date`;
      // The same rules as `financial`, one step at a time, so the steps add up to
      // it. Days suit a chart of about a month; anything longer is by month.
      const span = q.from ? (Date.parse(end) - Date.parse(q.from)) / 86400000 : Infinity;
      const step = span <= 45 ? 'day' : 'month';
      const points = await tx.$queryRaw<{date: string; sales: string; purchases: string; expenses: string; production: string; cogs: string | null; inventoryLoss: string | null; net: string | null}[]>`
        WITH invoices AS (
          SELECT id, reverses_id, date_trunc(${step}, date::timestamp)::date step, total * CASE WHEN reverses_id IS NULL THEN 1 ELSE -1 END amount FROM sale_invoices
          WHERE state = 'POSTED' AND date BETWEEN ${start}::date AND ${end}::date
        ), entries AS (
          SELECT id, reverses_id, invoice_id, kind, date_trunc(${step}, date::timestamp)::date step, amount, CASE WHEN reverses_id IS NULL THEN 1 ELSE -1 END sign FROM business_transactions
          WHERE state = 'POSTED' AND date BETWEEN ${start}::date AND ${end}::date
        ), sold AS (
          SELECT step, root, product_id, sum(quantity) quantity, sum(quantity*unit_cost) cost, bool_or(unit_cost IS NULL) uncosted FROM (
            SELECT i.step, coalesce(i.reverses_id, i.id) root, l.product_id, l.quantity::bigint quantity, l.unit_cost FROM invoices i JOIN sale_lines l ON l.invoice_id = i.id
            UNION ALL SELECT t.step, t.invoice_id, l.product_id, -l.quantity::bigint * t.sign, l.unit_cost FROM entries t JOIN business_lines l ON l.transaction_id = t.id WHERE t.kind = 'SALE_RETURN'
          ) units GROUP BY step, root, product_id
        ), costs AS (
          SELECT step, coalesce(sum(cost),0) cogs, bool_or(uncosted AND quantity <> 0) unknown FROM sold GROUP BY step
        ), lost AS (
          SELECT step, root, product_id, sum(quantity*unit_cost) cost, bool_or(unit_cost IS NULL) uncosted FROM (
            SELECT t.step, coalesce(t.reverses_id, t.id) root, l.product_id, CASE WHEN t.kind = 'DAMAGE' THEN coalesce(l.unit_cost, (SELECT c.corrected_cost FROM cost_corrections c
                JOIN business_lines o ON o.id = c.line_id WHERE o.transaction_id = coalesce(t.reverses_id, t.id) ORDER BY c.number DESC LIMIT 1)) ELSE l.unit_cost END unit_cost,
              CASE WHEN t.kind = 'DAMAGE' THEN -l.quantity::bigint ELSE l.damaged_quantity::bigint * t.sign END quantity
            FROM entries t JOIN business_lines l ON l.transaction_id = t.id WHERE t.kind IN ('DAMAGE','SALE_RETURN')
          ) units GROUP BY step, root, product_id HAVING sum(quantity) <> 0
        ), losses AS (
          SELECT step, coalesce(sum(cost),0) loss, bool_or(uncosted) unknown FROM lost GROUP BY step
        ), activity AS (
          SELECT step, amount sales, 0::numeric purchases, 0::numeric expenses, 0::bigint production FROM invoices
          UNION ALL SELECT step, CASE WHEN kind = 'SALE_RETURN' THEN -amount*sign ELSE 0 END,
            CASE kind WHEN 'PURCHASE' THEN amount*sign WHEN 'PURCHASE_RETURN' THEN -amount*sign ELSE 0 END, CASE WHEN kind = 'EXPENSE' THEN amount*sign ELSE 0 END, 0
            FROM entries WHERE kind IN ('SALE_RETURN','PURCHASE','PURCHASE_RETURN','EXPENSE')
          UNION ALL SELECT t.step, 0, 0, (l.total-l.discount+l.charges)*t.sign, 0 FROM entries t JOIN supply_lines l ON l.transaction_id = t.id
            WHERE t.kind = 'PURCHASE' AND l.category_id IS NOT NULL
          UNION ALL SELECT t.step, 0, 0, 0, l.quantity FROM entries t JOIN business_lines l ON l.transaction_id = t.id WHERE t.kind = 'PRODUCTION'
        ), totals AS (
          SELECT step, sum(sales) sales, sum(purchases) purchases, sum(expenses) expenses, sum(production) production FROM activity GROUP BY step
        ), steps AS (
          -- Quiet steps are points too, or the time axis would lie. Months start at
          -- the first with any activity, so "all time" does not begin in year one.
          SELECT generate_series(CASE WHEN ${step} = 'day' THEN ${start}::date ELSE (SELECT min(step) FROM (SELECT step FROM totals UNION ALL SELECT step FROM losses) active) END::timestamp,
            ${end < today ? end : today}::date::timestamp, ('1 ' || ${step})::interval)::date step
        ), figures AS (
          SELECT s.step, coalesce(t.sales,0) sales, coalesce(t.purchases,0) purchases, coalesce(t.expenses,0) expenses, coalesce(t.production,0) production,
            CASE WHEN NOT coalesce(c.unknown,false) THEN coalesce(c.cogs,0) END cogs, CASE WHEN NOT coalesce(l.unknown,false) THEN coalesce(l.loss,0) END loss
          FROM steps s LEFT JOIN totals t ON t.step = s.step LEFT JOIN costs c ON c.step = s.step LEFT JOIN losses l ON l.step = s.step
        )
        SELECT step::text date, sales::text, purchases::text, expenses::text, production::text, cogs::text, loss::text "inventoryLoss", (sales-cogs-loss-expenses)::text net FROM figures ORDER BY step`;
      const expenses = await tx.$queryRaw<AmountRow[]>`
        WITH spent AS (
          SELECT t.date, t.reverses_id, t.category_id, t.amount FROM business_transactions t WHERE t.kind='EXPENSE' AND t.state='POSTED'
          UNION ALL SELECT t.date, t.reverses_id, l.category_id, l.total-l.discount+l.charges FROM business_transactions t JOIN supply_lines l ON l.transaction_id=t.id
            WHERE t.kind='PURCHASE' AND t.state='POSTED' AND l.category_id IS NOT NULL
        )
        SELECT c.name label, sum(t.amount * CASE WHEN t.reverses_id IS NULL THEN 1 ELSE -1 END)::text amount
        FROM spent t JOIN expense_categories c ON c.id=t.category_id
          WHERE t.date BETWEEN ${start}::date AND ${end}::date GROUP BY c.id,c.name ORDER BY sum(t.amount) DESC,c.name`;
      // Materials are listed, never totalled: their units differ.
      const materials = end >= today
        ? Prisma.sql`SELECT id material_id, quantity FROM materials`
        : Prisma.sql`SELECT material_id, sum(quantity) quantity FROM material_movements WHERE date <= ${end}::date GROUP BY material_id`;
      const lowMaterials = await tx.$queryRaw<{id: string; name: string; unit: string; quantity: string; threshold: string}[]>`
        SELECT m.id, m.name, m.unit::text, coalesce(s.quantity,0)::text quantity, m.low_stock_threshold::text threshold
          FROM materials m LEFT JOIN (${materials}) s ON s.material_id = m.id
          WHERE m.is_active AND coalesce(s.quantity,0) <= m.low_stock_threshold ORDER BY m.name, m.id LIMIT 20`;
      const cashFlow = await tx.$queryRaw<AmountRow[]>`
        SELECT kind label, sum(amount)::text amount FROM account_entries
          WHERE kind NOT IN ('TRANSFER','OPENING','ACCOUNT_OPENING_CORRECTION') AND date BETWEEN ${start}::date AND ${end}::date
          GROUP BY kind ORDER BY kind`;
      return single({asOf: end, costBasis: 'STANDARD_COST_AT_SALE' as const, valuationBasis: 'CURRENT_STANDARD_COST' as const,
        financial, positions, stock, lowStock, lowMaterials, trend, series: {step, points}, expenses, cashFlow});
    }, {isolationLevel: 'RepeatableRead'});
  }
  @Get('breakdown') @RequireAccess({permissions: ['erp.read']})
  @ApiOperation({summary: 'Grouped report breakdown (sales/purchases/production by customer, supplier, product or employee; party balances)'})
  @ApiPage('A page of `{ id, name, amount, net }` rows. For `product-sales`, `amount` is gross line value and `net` is after each invoice’s discount and charges; `net` is null for every other grouping.', contract.breakdownRow)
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
          ? Prisma.sql`SELECT p.id,${productLabelSql} AS name,l.quantity value FROM business_lines l JOIN products p ON p.id=l.product_id
              JOIN business_transactions t ON t.id=l.transaction_id WHERE t.state='POSTED' AND t.kind='PRODUCTION' AND t.date BETWEEN ${start}::date AND ${end}::date`
          : Prisma.sql`SELECT e.id,e.name,l.quantity value FROM business_lines l JOIN business_transactions t ON t.id=l.transaction_id
              JOIN employees e ON e.id=t.employee_id WHERE t.state='POSTED' AND t.kind='PRODUCTION' AND t.date BETWEEN ${start}::date AND ${end}::date`
        : q.group === 'supplier-purchases'
          ? Prisma.sql`SELECT s.id,s.name,e.amount value FROM party_entries e JOIN suppliers s ON s.id=e.supplier_id
              WHERE e.kind IN ('PURCHASE','PURCHASE_RETURN') AND e.date BETWEEN ${start}::date AND ${end}::date`
          : q.group === 'customer-sales'
            ? Prisma.sql`SELECT c.id,c.name,e.amount value FROM party_entries e JOIN customers c ON c.id=e.customer_id
                WHERE e.kind IN ('INVOICE','SALE_RETURN') AND e.date BETWEEN ${start}::date AND ${end}::date`
            : Prisma.sql`SELECT p.id,${productLabelSql} AS name,l.total*l.sign value,(l.total
                  -round(l.off*l.upto/l.lines_total,2)+round(l.off*(l.upto-l.total)/l.lines_total,2)
                  +round(l.added*l.upto/l.lines_total,2)-round(l.added*(l.upto-l.total)/l.lines_total,2))*l.sign net
                FROM (SELECT l.product_id,l.total,i.discount off,i.charges added,CASE WHEN i.reverses_id IS NULL THEN 1 ELSE -1 END sign,
                    sum(l.total) OVER (PARTITION BY i.id) lines_total,
                    sum(l.total) OVER (PARTITION BY i.id ORDER BY l.product_id) upto
                  FROM sale_invoices i JOIN sale_lines l ON l.invoice_id=i.id
                  WHERE i.state='POSTED' AND i.date BETWEEN ${start}::date AND ${end}::date) l JOIN products p ON p.id=l.product_id
                UNION ALL SELECT p.id,${productLabelSql},l.total*r.sign,(l.total-l.discount+l.charges)*r.sign
                FROM (SELECT id,CASE WHEN reverses_id IS NULL THEN -1 ELSE 1 END sign FROM business_transactions WHERE state='POSTED' AND kind='SALE_RETURN'
                    AND date BETWEEN ${start}::date AND ${end}::date) r JOIN business_lines l ON l.transaction_id=r.id JOIN products p ON p.id=l.product_id`;
    // `net` spreads each invoice's discount and charges over its lines in
    // proportion to their value. Rounding the running share rather than each
    // line makes the parts add up to the invoice exactly, and ordering by
    // product makes a reversal undo the very same shares. Returns
    // carry shares worked out the same way (see return-math.ts).
    const net = q.group === 'product-sales' ? Prisma.sql`sum(net)` : Prisma.sql`NULL::numeric`;
    const products = q.group.startsWith('product-');
    const filtered = (found: string[]) => Prisma.sql`SELECT id,name,sum(value) value,${net} net FROM (${source}) entries
      WHERE ${products ? Prisma.sql`id=ANY(${found}::uuid[])` : Prisma.sql`name ILIKE ${'%' + literalSearch(q.search) + '%'}`}
        ${q.variant ? Prisma.sql`AND id IN (SELECT id FROM products WHERE variant::text IS NOT DISTINCT FROM ${q.variant === 'NONE' ? null : q.variant})` : Prisma.empty}
      GROUP BY id,name`;
    const order = q.order === 'name' ? Prisma.sql`name,id` : Prisma.sql`value DESC,name,id`;
    return this.database.requireClient().$transaction(async tx => {
      // Products are found as they are in the product list: by capacity too.
      const list = filtered(products ? await productIds(tx, q.search) : []);
      const rows = await tx.$queryRaw`SELECT id,name,value::text AS amount,net::text AS net FROM (${list}) totals ORDER BY ${order}
        LIMIT ${q.pageSize} OFFSET ${paginationOffset(q).skip}`;
      const [meta] = await tx.$queryRaw<{n:number}[]>`SELECT count(*)::int n FROM (${list}) totals`;
      return paginated(rows as unknown[], q, meta.n);
    }, {isolationLevel: 'RepeatableRead'});
  }

}
