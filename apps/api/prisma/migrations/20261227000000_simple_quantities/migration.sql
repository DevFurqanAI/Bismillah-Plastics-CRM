BEGIN;

-- A failed conversion leaves the preceding schema and all records intact.
LOCK TABLE products, customer_prices, finished_stock, stock_movements, sale_lines IN ACCESS EXCLUSIVE MODE;
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM finished_stock
    WHERE bundles::bigint * cans_per_bundle > 2147483647
  ) OR EXISTS (
    SELECT 1 FROM finished_stock s
    LEFT JOIN stock_movements m ON m.product_id = s.product_id
    GROUP BY s.product_id, s.bundles, s.cans_per_bundle
    HAVING coalesce(sum(m.bundles::bigint * m.cans_per_bundle), 0)
      <> s.bundles::bigint * s.cans_per_bundle
  ) OR EXISTS (
    SELECT 1 FROM stock_movements m LEFT JOIN finished_stock s USING (product_id)
    WHERE s.product_id IS NULL
  ) THEN
    RAISE EXCEPTION 'Stock cutover blocked: reconcile legacy movement history and check unit quantities fit a signed integer';
  END IF;
END $$;

ALTER TABLE products
  ALTER COLUMN code DROP NOT NULL,
  ALTER COLUMN material DROP NOT NULL,
  ALTER COLUMN cans_per_bundle DROP NOT NULL,
  ALTER COLUMN piecework_rate DROP NOT NULL,
  ADD COLUMN size varchar(80) NOT NULL DEFAULT '',
  ADD COLUMN selling_price numeric(14,2) NOT NULL DEFAULT 0 CHECK (selling_price >= 0),
  ADD COLUMN cost_price numeric(14,2) CHECK (cost_price >= 0),
  ADD COLUMN low_stock_threshold integer CHECK (low_stock_threshold >= 0);
ALTER TABLE customers ALTER COLUMN code DROP NOT NULL;
ALTER TABLE suppliers ALTER COLUMN code DROP NOT NULL;

ALTER TABLE finished_stock ADD COLUMN quantity integer NOT NULL DEFAULT 0 CHECK (quantity >= 0);
UPDATE finished_stock SET quantity = (bundles::bigint * cans_per_bundle)::integer;
ALTER TABLE finished_stock ALTER COLUMN bundles DROP NOT NULL, ALTER COLUMN bundles DROP DEFAULT,
  ALTER COLUMN cans_per_bundle DROP NOT NULL;

ALTER TABLE sale_invoices ALTER COLUMN customer_code DROP NOT NULL;
ALTER TABLE sale_lines ALTER COLUMN product_code DROP NOT NULL, ALTER COLUMN cans_per_bundle DROP NOT NULL;
ALTER TABLE sale_lines RENAME COLUMN bundles TO quantity;
ALTER TABLE stock_movements ALTER COLUMN cans_per_bundle DROP NOT NULL;
ALTER TABLE stock_movements RENAME COLUMN bundles TO quantity;
ALTER TABLE customer_prices ADD COLUMN legacy_bundle_rate numeric(14,2);
UPDATE customer_prices SET legacy_bundle_rate = rate;
ALTER TABLE customer_prices ALTER COLUMN rate DROP NOT NULL;
UPDATE customer_prices SET rate = NULL;

COMMIT;
