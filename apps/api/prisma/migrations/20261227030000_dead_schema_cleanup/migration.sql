-- Remove dead schema left over from the pre-v0.8 bundle/code model.
-- No API path writes or reads these columns; verified zero source references before dropping.
BEGIN;

DROP TABLE IF EXISTS sales_requests;

ALTER TABLE products DROP COLUMN IF EXISTS code;
ALTER TABLE products DROP COLUMN IF EXISTS material;
ALTER TABLE products DROP COLUMN IF EXISTS cans_per_bundle;
ALTER TABLE products DROP COLUMN IF EXISTS piecework_rate;

ALTER TABLE customers DROP COLUMN IF EXISTS code;
ALTER TABLE suppliers DROP COLUMN IF EXISTS code;

-- Never-populated snapshot columns left over from the same removed code model.
ALTER TABLE sale_invoices DROP COLUMN IF EXISTS customer_code;
ALTER TABLE sale_lines DROP COLUMN IF EXISTS product_code;

COMMIT;
