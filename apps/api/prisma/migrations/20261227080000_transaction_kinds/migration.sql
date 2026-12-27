-- New transaction kinds. Separate from the next migration because PostgreSQL
-- cannot use an enum value in the transaction that adds it.
-- Forward-only: an enum value cannot be removed again.
ALTER TYPE "BusinessKind" ADD VALUE IF NOT EXISTS 'SALE_RETURN';
ALTER TYPE "BusinessKind" ADD VALUE IF NOT EXISTS 'PURCHASE_RETURN';
ALTER TYPE "BusinessKind" ADD VALUE IF NOT EXISTS 'CUSTOMER_REFUND';
ALTER TYPE "BusinessKind" ADD VALUE IF NOT EXISTS 'SUPPLIER_REFUND';
ALTER TYPE "BusinessKind" ADD VALUE IF NOT EXISTS 'CUSTOMER_OPENING_CREDIT';
ALTER TYPE "BusinessKind" ADD VALUE IF NOT EXISTS 'SUPPLIER_OPENING_ADVANCE';
ALTER TYPE "BusinessKind" ADD VALUE IF NOT EXISTS 'ACCOUNT_OPENING_CORRECTION';
