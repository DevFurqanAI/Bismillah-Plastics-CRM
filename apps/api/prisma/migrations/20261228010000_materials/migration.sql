-- Materials, kept apart from finished products. Additive: no existing table,
-- row or figure changes, and purchases recorded before this stay as they are.
BEGIN;

CREATE TYPE "MaterialClass" AS ENUM ('PURE_DANA','RECYCLED_DANA_PURCHASED','RECYCLED_DANA_INTERNAL','SCRAP','COLOUR','OTHER');
CREATE TYPE "MaterialUnit" AS ENUM ('KG','G','L','PIECE','BAG','ROLL');

CREATE TABLE materials (
  id uuid PRIMARY KEY,
  name varchar(160) NOT NULL CHECK (btrim(name) <> ''),
  classification "MaterialClass" NOT NULL,
  unit "MaterialUnit" NOT NULL,
  notes varchar(1000) NOT NULL DEFAULT '',
  low_stock_threshold numeric(14,3) CHECK (low_stock_threshold >= 0),
  -- The running total of material_movements, written only with a movement.
  quantity numeric(14,3) NOT NULL DEFAULT 0 CONSTRAINT material_stock_not_negative CHECK (quantity >= 0),
  is_active boolean NOT NULL DEFAULT true,
  revision integer NOT NULL DEFAULT 1,
  created_at timestamptz(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at timestamptz(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX materials_is_active_name_idx ON materials(is_active, name);

-- What a transaction bought, used, made or corrected, other than finished
-- products. A line is a stocked material or, on a bill, a service or supply
-- that is not stocked and belongs to an expense category.
CREATE TABLE supply_lines (
  id uuid PRIMARY KEY,
  transaction_id uuid NOT NULL REFERENCES business_transactions(id) ON DELETE RESTRICT ON UPDATE CASCADE,
  position integer NOT NULL,
  material_id uuid REFERENCES materials(id) ON DELETE RESTRICT ON UPDATE CASCADE,
  category_id uuid REFERENCES expense_categories(id) ON DELETE RESTRICT ON UPDATE CASCADE,
  -- As they were when posted, so that a renamed material does not rename history.
  description varchar(160) NOT NULL,
  classification "MaterialClass",
  unit "MaterialUnit",
  quantity numeric(14,3) NOT NULL,
  rate numeric(14,2) NOT NULL DEFAULT 0,
  total numeric(14,2) NOT NULL DEFAULT 0,
  -- This line's share of the document's discount and charges.
  discount numeric(14,2) NOT NULL DEFAULT 0,
  charges numeric(14,2) NOT NULL DEFAULT 0,
  -- How the quantity is known.
  basis varchar(10) NOT NULL DEFAULT 'ENTERED' CHECK (basis IN ('ENTERED','ESTIMATED','MEASURED','COUNTED')),
  book_quantity numeric(14,3),
  counted_quantity numeric(14,3) CHECK (counted_quantity >= 0),
  purchase_line_id uuid REFERENCES supply_lines(id) ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT supply_line_subject CHECK (
    num_nonnulls(material_id, category_id) = 1
    AND num_nonnulls(material_id, classification, unit) IN (0, 3)
    AND (category_id IS NULL OR (abs(quantity) = 1 AND total > 0 AND purchase_line_id IS NULL))),
  CONSTRAINT supply_line_amounts CHECK (rate >= 0 AND total >= 0 AND discount >= 0 AND charges >= 0 AND discount <= total),
  CONSTRAINT supply_line_count CHECK (
    CASE WHEN basis = 'COUNTED' THEN num_nonnulls(book_quantity, counted_quantity) = 2 AND abs(quantity) = abs(counted_quantity - book_quantity)
      ELSE num_nonnulls(book_quantity, counted_quantity) = 0 AND quantity <> 0 END),
  UNIQUE (transaction_id, position),
  UNIQUE (transaction_id, material_id)
);
CREATE INDEX supply_lines_material_id_idx ON supply_lines(material_id);
CREATE INDEX supply_lines_category_id_idx ON supply_lines(category_id);
CREATE INDEX supply_lines_purchase_line_id_idx ON supply_lines(purchase_line_id);

CREATE TABLE material_movements (
  id uuid PRIMARY KEY,
  material_id uuid NOT NULL REFERENCES materials(id) ON DELETE RESTRICT ON UPDATE CASCADE,
  transaction_id uuid REFERENCES business_transactions(id) ON DELETE RESTRICT ON UPDATE CASCADE,
  request_id uuid UNIQUE,
  date date NOT NULL,
  kind varchar(16) NOT NULL,
  quantity numeric(14,3) NOT NULL,
  notes varchar(500) NOT NULL DEFAULT '',
  actor_id uuid NOT NULL,
  created_at timestamptz(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT material_movement_source CHECK (
    CASE WHEN kind = 'OPENING' THEN quantity > 0 AND request_id IS NOT NULL AND transaction_id IS NULL
      ELSE transaction_id IS NOT NULL AND request_id IS NULL AND CASE
        WHEN kind IN ('PURCHASE','RECYCLED') THEN quantity > 0
        WHEN kind IN ('PURCHASE_RETURN','CONSUMPTION','SCRAP_USED','DAMAGE') THEN quantity < 0
        WHEN kind IN ('ADJUSTMENT','COUNT','REVERSAL') THEN quantity <> 0
        ELSE false END
    END)
);
CREATE INDEX material_movements_material_id_date_idx ON material_movements(material_id, date);
CREATE INDEX material_movements_transaction_id_idx ON material_movements(transaction_id);

COMMIT;
