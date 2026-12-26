BEGIN;
-- CreateEnum
CREATE TYPE "BusinessKind" AS ENUM ('PURCHASE', 'SUPPLIER_PAYMENT', 'CUSTOMER_PAYMENT', 'SUPPLIER_OPENING', 'CUSTOMER_OPENING', 'PRODUCTION', 'ADJUSTMENT', 'DAMAGE', 'EXPENSE', 'CONTRIBUTION', 'WITHDRAWAL', 'TRANSFER');

-- CreateEnum
CREATE TYPE "PostingState" AS ENUM ('DRAFT', 'POSTED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "AccountKind" AS ENUM ('CASH', 'BANK');

-- AlterTable
ALTER TABLE "sale_invoices" ADD COLUMN     "cancellation_reason" VARCHAR(500),
ADD COLUMN     "cancelled_by" UUID,
ADD COLUMN     "cancelled_on" DATE,
ADD COLUMN     "charges" DECIMAL(14,2) NOT NULL DEFAULT 0,
ADD COLUMN     "discount" DECIMAL(14,2) NOT NULL DEFAULT 0,
ADD COLUMN     "posted_at" TIMESTAMPTZ(3),
ADD COLUMN     "posted_by" UUID,
ADD COLUMN     "state" "PostingState" NOT NULL DEFAULT 'POSTED',
ADD COLUMN     "subtotal" DECIMAL(14,2);

-- AlterTable
ALTER TABLE "sale_receipts" ADD COLUMN     "account_id" UUID,
ADD COLUMN     "reference" VARCHAR(100) NOT NULL DEFAULT '',
ADD COLUMN     "reversal_reason" VARCHAR(500),
ADD COLUMN     "reversed_by" UUID,
ADD COLUMN     "reversed_on" DATE;

-- AlterTable
ALTER TABLE "stock_movements" ADD COLUMN     "transaction_id" UUID;

-- CreateTable
CREATE TABLE "payment_accounts" (
    "id" UUID NOT NULL,
    "name" VARCHAR(120) NOT NULL,
    "kind" "AccountKind" NOT NULL,
    "details" VARCHAR(300) NOT NULL DEFAULT '',
    "opening_balance" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "opening_date" DATE NOT NULL,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "revision" INTEGER NOT NULL DEFAULT 1,
    "actor_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "payment_accounts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "employees" (
    "id" UUID NOT NULL,
    "name" VARCHAR(160) NOT NULL,
    "phone" VARCHAR(40) NOT NULL DEFAULT '',
    "address" VARCHAR(300) NOT NULL DEFAULT '',
    "joining_date" DATE NOT NULL,
    "designation" VARCHAR(120) NOT NULL DEFAULT '',
    "employment_type" VARCHAR(80) NOT NULL DEFAULT '',
    "notes" VARCHAR(500) NOT NULL DEFAULT '',
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "revision" INTEGER NOT NULL DEFAULT 1,

    CONSTRAINT "employees_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "expense_categories" (
    "id" UUID NOT NULL,
    "name" VARCHAR(120) NOT NULL,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "revision" INTEGER NOT NULL DEFAULT 1,

    CONSTRAINT "expense_categories_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "business_transactions" (
    "id" UUID NOT NULL,
    "number" SERIAL NOT NULL,
    "kind" "BusinessKind" NOT NULL,
    "state" "PostingState" NOT NULL DEFAULT 'POSTED',
    "date" DATE NOT NULL,
    "subtotal" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "discount" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "charges" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "amount" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "reference" VARCHAR(100) NOT NULL DEFAULT '',
    "notes" VARCHAR(500) NOT NULL DEFAULT '',
    "party_name" VARCHAR(160) NOT NULL DEFAULT '',
    "customer_id" UUID,
    "supplier_id" UUID,
    "employee_id" UUID,
    "category_id" UUID,
    "incoming_id" UUID,
    "outgoing_id" UUID,
    "bill_id" UUID,
    "reverses_id" UUID,
    "actor_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "posted_at" TIMESTAMPTZ(3),
    "posted_by" UUID,

    CONSTRAINT "business_transactions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "business_lines" (
    "id" UUID NOT NULL,
    "transaction_id" UUID NOT NULL,
    "product_id" UUID NOT NULL,
    "product_name" VARCHAR(160) NOT NULL,
    "quantity" INTEGER NOT NULL,
    "rate" DECIMAL(14,2) NOT NULL,
    "total" DECIMAL(14,2) NOT NULL,

    CONSTRAINT "business_lines_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "erp_requests" (
    "id" UUID NOT NULL,
    "fingerprint" CHAR(64) NOT NULL,
    "actor_id" UUID NOT NULL,
    "result_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "erp_requests_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "business_settings" (
    "id" INTEGER NOT NULL,
    "name" VARCHAR(160) NOT NULL,
    "phone" VARCHAR(40) NOT NULL DEFAULT '',
    "email" VARCHAR(254) NOT NULL DEFAULT '',
    "address" VARCHAR(300) NOT NULL DEFAULT '',
    "invoice_footer" VARCHAR(500) NOT NULL DEFAULT '',
    "revision" INTEGER NOT NULL DEFAULT 1,

    CONSTRAINT "business_settings_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "business_audit" (
    "id" UUID NOT NULL,
    "actor_id" UUID NOT NULL,
    "subject_id" VARCHAR(40) NOT NULL,
    "action" VARCHAR(40) NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "business_audit_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "payment_accounts_name_key" ON "payment_accounts"("name");

-- CreateIndex
CREATE INDEX "employees_name_idx" ON "employees"("name");

-- CreateIndex
CREATE UNIQUE INDEX "expense_categories_name_key" ON "expense_categories"("name");

-- CreateIndex
CREATE UNIQUE INDEX "business_transactions_number_key" ON "business_transactions"("number");

-- CreateIndex
CREATE UNIQUE INDEX "business_transactions_reverses_id_key" ON "business_transactions"("reverses_id");

-- CreateIndex
CREATE INDEX "business_transactions_kind_date_idx" ON "business_transactions"("kind", "date");

-- CreateIndex
CREATE INDEX "business_transactions_customer_id_date_idx" ON "business_transactions"("customer_id", "date");

-- CreateIndex
CREATE INDEX "business_transactions_supplier_id_date_idx" ON "business_transactions"("supplier_id", "date");

-- CreateIndex
CREATE INDEX "business_transactions_employee_id_date_idx" ON "business_transactions"("employee_id", "date");

-- CreateIndex
CREATE INDEX "business_transactions_incoming_id_date_idx" ON "business_transactions"("incoming_id", "date");

-- CreateIndex
CREATE INDEX "business_transactions_outgoing_id_date_idx" ON "business_transactions"("outgoing_id", "date");

-- CreateIndex
CREATE INDEX "business_transactions_bill_id_idx" ON "business_transactions"("bill_id");

-- CreateIndex
CREATE INDEX "business_lines_product_id_idx" ON "business_lines"("product_id");

-- CreateIndex
CREATE UNIQUE INDEX "business_lines_transaction_id_product_id_key" ON "business_lines"("transaction_id", "product_id");

-- CreateIndex
CREATE INDEX "business_audit_created_at_idx" ON "business_audit"("created_at");

-- CreateIndex
CREATE INDEX "sale_receipts_account_id_date_idx" ON "sale_receipts"("account_id", "date");

-- CreateIndex
CREATE INDEX "stock_movements_transaction_id_idx" ON "stock_movements"("transaction_id");

-- AddForeignKey
ALTER TABLE "stock_movements" ADD CONSTRAINT "stock_movements_transaction_id_fkey" FOREIGN KEY ("transaction_id") REFERENCES "business_transactions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sale_receipts" ADD CONSTRAINT "sale_receipts_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "payment_accounts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "business_transactions" ADD CONSTRAINT "business_transactions_customer_id_fkey" FOREIGN KEY ("customer_id") REFERENCES "customers"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "business_transactions" ADD CONSTRAINT "business_transactions_supplier_id_fkey" FOREIGN KEY ("supplier_id") REFERENCES "suppliers"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "business_transactions" ADD CONSTRAINT "business_transactions_employee_id_fkey" FOREIGN KEY ("employee_id") REFERENCES "employees"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "business_transactions" ADD CONSTRAINT "business_transactions_category_id_fkey" FOREIGN KEY ("category_id") REFERENCES "expense_categories"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "business_transactions" ADD CONSTRAINT "business_transactions_incoming_id_fkey" FOREIGN KEY ("incoming_id") REFERENCES "payment_accounts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "business_transactions" ADD CONSTRAINT "business_transactions_outgoing_id_fkey" FOREIGN KEY ("outgoing_id") REFERENCES "payment_accounts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "business_transactions" ADD CONSTRAINT "business_transactions_bill_id_fkey" FOREIGN KEY ("bill_id") REFERENCES "business_transactions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "business_transactions" ADD CONSTRAINT "business_transactions_reverses_id_fkey" FOREIGN KEY ("reverses_id") REFERENCES "business_transactions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "business_lines" ADD CONSTRAINT "business_lines_transaction_id_fkey" FOREIGN KEY ("transaction_id") REFERENCES "business_transactions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "business_lines" ADD CONSTRAINT "business_lines_product_id_fkey" FOREIGN KEY ("product_id") REFERENCES "products"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


ALTER TABLE stock_movements DROP CONSTRAINT stock_movements_check;
ALTER TABLE stock_movements ADD CONSTRAINT stock_movement_source CHECK (
  (kind = 'OPENING' AND quantity > 0 AND request_id IS NOT NULL AND invoice_id IS NULL AND transaction_id IS NULL)
  OR (kind = 'SALE' AND quantity < 0 AND invoice_id IS NOT NULL AND transaction_id IS NULL AND request_id IS NULL)
  OR (kind = 'SALE_RETURN' AND quantity > 0 AND invoice_id IS NOT NULL AND transaction_id IS NULL AND request_id IS NULL AND cans_per_bundle IS NULL)
  OR (kind IN ('PURCHASE','PRODUCTION','ADJUSTMENT','DAMAGE','REVERSAL')
    AND quantity <> 0 AND transaction_id IS NOT NULL AND invoice_id IS NULL AND request_id IS NULL AND cans_per_bundle IS NULL)
);
ALTER TABLE sale_invoices ADD CONSTRAINT sale_invoice_amounts CHECK (
  discount >= 0 AND charges >= 0 AND (subtotal IS NULL OR (subtotal >= discount AND total = subtotal - discount + charges))
);
ALTER TABLE business_lines ADD CONSTRAINT business_line_amount CHECK (quantity <> 0 AND rate >= 0 AND total = abs(quantity::bigint) * rate);
ALTER TABLE business_transactions ADD CONSTRAINT business_amount_valid CHECK (
  subtotal >= 0 AND discount >= 0 AND charges >= 0 AND amount >= 0
  AND (kind <> 'PURCHASE' OR (subtotal >= discount AND amount = subtotal - discount + charges AND amount > 0))
);
ALTER TABLE business_transactions ADD CONSTRAINT business_transfer_distinct CHECK (
  incoming_id IS NULL OR outgoing_id IS NULL OR incoming_id <> outgoing_id
);
ALTER TABLE payment_accounts ADD CONSTRAINT payment_account_opening CHECK (opening_balance >= 0);
CREATE UNIQUE INDEX customer_one_opening ON business_transactions(customer_id) WHERE kind = 'CUSTOMER_OPENING' AND reverses_id IS NULL;
CREATE UNIQUE INDEX supplier_one_opening ON business_transactions(supplier_id) WHERE kind = 'SUPPLIER_OPENING' AND reverses_id IS NULL;

CREATE VIEW account_entries AS
 SELECT id, id AS account_id, opening_date AS date, created_at, 'OPENING'::text AS kind, opening_balance AS amount,
   ''::text AS reference, ''::text AS notes, actor_id FROM payment_accounts
 UNION ALL
 SELECT id, incoming_id, date, created_at, kind::text, CASE WHEN reverses_id IS NULL THEN amount ELSE -amount END, reference, notes, actor_id
   FROM business_transactions WHERE state = 'POSTED' AND incoming_id IS NOT NULL
 UNION ALL
 SELECT id, outgoing_id, date, created_at, kind::text, CASE WHEN reverses_id IS NULL THEN -amount ELSE amount END, reference, notes, actor_id
   FROM business_transactions WHERE state = 'POSTED' AND outgoing_id IS NOT NULL
 UNION ALL
 SELECT id, account_id, date, created_at, 'CUSTOMER_RECEIPT', amount, reference, notes, actor_id
   FROM sale_receipts WHERE account_id IS NOT NULL
 UNION ALL
 SELECT id, account_id, reversed_on, created_at, 'RECEIPT_REVERSAL', -amount, reference, reversal_reason, reversed_by
   FROM sale_receipts WHERE account_id IS NOT NULL AND reversed_on IS NOT NULL;

CREATE VIEW party_entries AS
 SELECT id, customer_id, NULL::uuid AS supplier_id, date, created_at, 'INVOICE'::text AS kind, total AS amount,
   ('INV-' || number) AS reference, notes FROM sale_invoices WHERE state <> 'DRAFT' AND (state <> 'CANCELLED' OR posted_at IS NOT NULL)
 UNION ALL
 SELECT id, customer_id, NULL::uuid, cancelled_on, created_at, 'SALE_RETURN', -total,
   ('INV-' || number), cancellation_reason FROM sale_invoices WHERE state = 'CANCELLED' AND posted_at IS NOT NULL
 UNION ALL
 SELECT r.id, i.customer_id, NULL::uuid, r.date, r.created_at, 'CUSTOMER_RECEIPT', -r.amount,
   ('REC-' || r.number), r.notes FROM sale_receipts r JOIN sale_invoices i ON i.id = r.invoice_id
 UNION ALL
 SELECT r.id, i.customer_id, NULL::uuid, r.reversed_on, r.created_at, 'RECEIPT_REVERSAL', r.amount,
   ('REC-' || r.number), r.reversal_reason FROM sale_receipts r JOIN sale_invoices i ON i.id = r.invoice_id WHERE r.reversed_on IS NOT NULL
 UNION ALL
 SELECT id, customer_id, supplier_id, date, created_at, kind::text,
   (CASE WHEN kind IN ('CUSTOMER_PAYMENT','SUPPLIER_PAYMENT') THEN -amount ELSE amount END)
      * (CASE WHEN reverses_id IS NULL THEN 1 ELSE -1 END),
   (kind::text || '-' || number), notes
   FROM business_transactions WHERE state = 'POSTED' AND (customer_id IS NOT NULL OR supplier_id IS NOT NULL);
COMMIT;
