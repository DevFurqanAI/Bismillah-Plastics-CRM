-- Cans made from pure dana and cans made from recycled dana are different
-- products, each with its own stock, prices, cost and history. Additive:
-- existing products keep every figure and stay unclassified until someone says
-- which they are. They can be sold meanwhile, but not produced.
BEGIN;

CREATE TYPE "ProductVariant" AS ENUM ('PURE','RECYCLED');
ALTER TABLE products ADD COLUMN variant "ProductVariant";
CREATE INDEX products_variant_idx ON products(variant);

-- Once stock has moved under a variant, changing it would rewrite what was made
-- and sold. Setting it for the first time is allowed.
CREATE FUNCTION product_variant_is_fixed() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
BEGIN
  IF OLD.variant IS NOT NULL AND NEW.variant IS DISTINCT FROM OLD.variant
     AND (EXISTS (SELECT 1 FROM stock_movements WHERE product_id = OLD.id) OR EXISTS (SELECT 1 FROM sale_lines WHERE product_id = OLD.id)) THEN
    RAISE EXCEPTION 'product % has history under its variant', OLD.id USING ERRCODE = 'check_violation', CONSTRAINT = 'product_variant_is_fixed';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER product_variant_is_fixed BEFORE UPDATE OF variant ON products
  FOR EACH ROW EXECUTE FUNCTION product_variant_is_fixed();

-- The rule itself, whatever wrote the rows: a production uses pure dana or
-- recycled dana, never both, and makes the product of that variant. Bought and
-- own recycled dana may be used together, each on its own line. Checked at
-- commit, when the lines of the entry are all there.
CREATE FUNCTION production_matches_variant() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
DECLARE pure boolean; recycled boolean;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM business_transactions WHERE id = NEW.transaction_id AND kind = 'PRODUCTION') THEN RETURN NULL; END IF;
  SELECT coalesce(bool_or(classification = 'PURE_DANA'), false),
         coalesce(bool_or(classification IN ('RECYCLED_DANA_PURCHASED','RECYCLED_DANA_INTERNAL')), false)
    INTO pure, recycled FROM supply_lines WHERE transaction_id = NEW.transaction_id;
  IF pure = recycled OR EXISTS (
    SELECT 1 FROM business_lines l JOIN products p ON p.id = l.product_id
    WHERE l.transaction_id = NEW.transaction_id
      AND p.variant IS DISTINCT FROM (CASE WHEN pure THEN 'PURE' ELSE 'RECYCLED' END)::"ProductVariant") THEN
    RAISE EXCEPTION 'production % does not match its dana', NEW.transaction_id USING ERRCODE = 'check_violation', CONSTRAINT = 'production_matches_variant';
  END IF;
  RETURN NULL;
END $$;
CREATE CONSTRAINT TRIGGER production_matches_variant AFTER INSERT OR UPDATE ON supply_lines
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION production_matches_variant();

COMMIT;
