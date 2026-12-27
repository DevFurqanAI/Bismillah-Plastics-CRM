-- The cost of damage recorded before costs were saved with it. The damage
-- itself is not touched: a correction is a new row beside it, and a mistake in
-- one is put right by the next. Only the latest counts. Nothing is filled in.
BEGIN;
CREATE TABLE cost_corrections (
  id uuid PRIMARY KEY,
  number serial NOT NULL UNIQUE,
  line_id uuid NOT NULL REFERENCES business_lines(id) ON DELETE RESTRICT ON UPDATE CASCADE,
  previous_cost numeric(14,2),
  corrected_cost numeric(14,2) NOT NULL CHECK (corrected_cost > 0),
  reason varchar(500) NOT NULL CHECK (btrim(reason) <> ''),
  date date NOT NULL,
  actor_id uuid NOT NULL,
  created_at timestamptz(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX cost_corrections_line_id_idx ON cost_corrections(line_id);
COMMIT;
