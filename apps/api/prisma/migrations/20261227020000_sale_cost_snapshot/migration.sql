ALTER TABLE sale_lines ADD COLUMN unit_cost numeric(14,2) CHECK (unit_cost >= 0);
