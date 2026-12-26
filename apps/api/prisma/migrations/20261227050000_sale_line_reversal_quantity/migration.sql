-- sale_lines previously required a strictly positive quantity (a leftover
-- constraint from the old bundles column it was renamed from), which blocks
-- the new invoice-reversal mechanism from inserting negated line quantities.
-- Relax it to the same "signed quantity, magnitude-based total" convention
-- already used by business_lines.
BEGIN;

ALTER TABLE sale_lines DROP CONSTRAINT sale_lines_bundles_check;
ALTER TABLE sale_lines ADD CONSTRAINT sale_lines_quantity_check CHECK (quantity <> 0);

ALTER TABLE sale_lines DROP CONSTRAINT sale_lines_check;
ALTER TABLE sale_lines ADD CONSTRAINT sale_lines_total_check CHECK (total = rate * abs(quantity::bigint));

COMMIT;
