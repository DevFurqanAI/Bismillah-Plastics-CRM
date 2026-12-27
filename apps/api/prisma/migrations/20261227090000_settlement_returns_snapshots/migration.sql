-- Payment allocation, partial returns, loss at standard cost, and document
-- snapshots. Additive: every existing row keeps its values, new columns start
-- empty, and nothing about the past is inferred.
BEGIN;

-- FIN-07. `settled` is generated so that it cannot disagree with its parts,
-- and the check stops any writer from settling an invoice twice over.
ALTER TABLE sale_invoices
  ADD COLUMN credited numeric(14,2) NOT NULL DEFAULT 0,
  ADD COLUMN settled numeric(14,2) GENERATED ALWAYS AS (received + credited) STORED,
  ADD COLUMN issued_as jsonb,
  ADD CONSTRAINT sale_invoice_settled CHECK (credited >= 0 AND received + credited <= total);
ALTER TABLE sale_receipts ADD COLUMN issued_as jsonb;

ALTER TABLE business_transactions
  ADD COLUMN invoice_id uuid REFERENCES sale_invoices(id) ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD COLUMN source_id uuid REFERENCES business_transactions(id) ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD COLUMN issued_as jsonb;
CREATE INDEX business_transactions_invoice_id_idx ON business_transactions(invoice_id);
CREATE INDEX business_transactions_source_id_idx ON business_transactions(source_id);

-- FIN-04. Existing damage has no recorded cost and stays unknown.
ALTER TABLE business_lines
  ADD COLUMN unit_cost numeric(14,2),
  ADD COLUMN sale_line_id uuid REFERENCES sale_lines(id) ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD COLUMN purchase_line_id uuid REFERENCES business_lines(id) ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD COLUMN discount numeric(14,2) NOT NULL DEFAULT 0,
  ADD COLUMN charges numeric(14,2) NOT NULL DEFAULT 0,
  ADD COLUMN damaged_quantity integer NOT NULL DEFAULT 0,
  ADD CONSTRAINT business_line_cost CHECK (unit_cost >= 0),
  ADD CONSTRAINT business_line_return CHECK (
    discount >= 0 AND charges >= 0 AND discount <= total
    AND damaged_quantity >= 0 AND damaged_quantity <= abs(quantity)
    AND num_nonnulls(sale_line_id, purchase_line_id) <= 1
    AND (sale_line_id IS NOT NULL OR damaged_quantity = 0)
    AND (num_nonnulls(sale_line_id, purchase_line_id) = 1 OR (discount = 0 AND charges = 0)));
CREATE INDEX business_lines_sale_line_id_idx ON business_lines(sale_line_id);
CREATE INDEX business_lines_purchase_line_id_idx ON business_lines(purchase_line_id);

CREATE TABLE payment_allocations (
  id uuid PRIMARY KEY,
  source_id uuid NOT NULL REFERENCES business_transactions(id) ON DELETE RESTRICT ON UPDATE CASCADE,
  invoice_id uuid REFERENCES sale_invoices(id) ON DELETE RESTRICT ON UPDATE CASCADE,
  document_id uuid REFERENCES business_transactions(id) ON DELETE RESTRICT ON UPDATE CASCADE,
  amount numeric(14,2) NOT NULL CHECK (amount > 0),
  date date NOT NULL,
  actor_id uuid NOT NULL,
  created_at timestamptz(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  released_on date,
  released_at timestamptz(3),
  released_by uuid,
  release_reason varchar(500),
  CONSTRAINT allocation_target CHECK (num_nonnulls(invoice_id, document_id) = 1 AND document_id IS DISTINCT FROM source_id),
  CONSTRAINT allocation_release CHECK (
    num_nonnulls(released_on, released_at, released_by, release_reason) IN (0, 4)
    AND (released_on IS NULL OR released_on >= date))
);
CREATE INDEX payment_allocations_source_id_idx ON payment_allocations(source_id);
CREATE INDEX payment_allocations_invoice_id_idx ON payment_allocations(invoice_id);
CREATE INDEX payment_allocations_document_id_idx ON payment_allocations(document_id);

-- What each kind must and must not carry, now with the new kinds. NOT VALID as
-- before: enforced for new and changed rows, without judging history.
ALTER TABLE business_transactions DROP CONSTRAINT business_kind_shape;
ALTER TABLE business_transactions ADD CONSTRAINT business_kind_shape CHECK (
  CASE kind
    WHEN 'PURCHASE' THEN supplier_id IS NOT NULL AND incoming_id IS NULL AND outgoing_id IS NULL AND bill_id IS NULL
    WHEN 'SUPPLIER_PAYMENT' THEN supplier_id IS NOT NULL AND outgoing_id IS NOT NULL AND incoming_id IS NULL AND amount > 0
    WHEN 'CUSTOMER_PAYMENT' THEN customer_id IS NOT NULL AND incoming_id IS NOT NULL AND outgoing_id IS NULL AND amount > 0
    WHEN 'SUPPLIER_OPENING' THEN supplier_id IS NOT NULL AND incoming_id IS NULL AND outgoing_id IS NULL AND amount > 0
    WHEN 'SUPPLIER_OPENING_ADVANCE' THEN supplier_id IS NOT NULL AND incoming_id IS NULL AND outgoing_id IS NULL AND amount > 0
    WHEN 'CUSTOMER_OPENING' THEN customer_id IS NOT NULL AND incoming_id IS NULL AND outgoing_id IS NULL AND amount > 0
    WHEN 'CUSTOMER_OPENING_CREDIT' THEN customer_id IS NOT NULL AND incoming_id IS NULL AND outgoing_id IS NULL AND amount > 0
    WHEN 'SALE_RETURN' THEN customer_id IS NOT NULL AND invoice_id IS NOT NULL AND incoming_id IS NULL AND outgoing_id IS NULL
      AND amount = subtotal - discount + charges
    WHEN 'PURCHASE_RETURN' THEN supplier_id IS NOT NULL AND source_id IS NOT NULL AND incoming_id IS NULL AND outgoing_id IS NULL
      AND amount = subtotal - discount + charges
    WHEN 'CUSTOMER_REFUND' THEN customer_id IS NOT NULL AND source_id IS NOT NULL AND outgoing_id IS NOT NULL AND incoming_id IS NULL AND amount > 0
    WHEN 'SUPPLIER_REFUND' THEN supplier_id IS NOT NULL AND source_id IS NOT NULL AND incoming_id IS NOT NULL AND outgoing_id IS NULL AND amount > 0
    WHEN 'ACCOUNT_OPENING_CORRECTION' THEN num_nonnulls(incoming_id, outgoing_id) = 1 AND amount > 0
    WHEN 'EXPENSE' THEN category_id IS NOT NULL AND outgoing_id IS NOT NULL AND incoming_id IS NULL AND amount > 0
    WHEN 'CONTRIBUTION' THEN incoming_id IS NOT NULL AND outgoing_id IS NULL AND amount > 0
    WHEN 'WITHDRAWAL' THEN outgoing_id IS NOT NULL AND incoming_id IS NULL AND amount > 0
    WHEN 'TRANSFER' THEN incoming_id IS NOT NULL AND outgoing_id IS NOT NULL AND amount > 0
    ELSE incoming_id IS NULL AND outgoing_id IS NULL AND amount = 0
  END
  AND (invoice_id IS NULL OR kind = 'SALE_RETURN')
  AND (source_id IS NULL OR kind IN ('PURCHASE_RETURN','CUSTOMER_REFUND','SUPPLIER_REFUND'))
) NOT VALID;

-- A partial return belongs to a transaction, a whole reversal to an invoice.
ALTER TABLE stock_movements DROP CONSTRAINT stock_movement_source;
ALTER TABLE stock_movements ADD CONSTRAINT stock_movement_source CHECK (
  (kind = 'OPENING' AND quantity > 0 AND request_id IS NOT NULL AND invoice_id IS NULL AND transaction_id IS NULL)
  OR (kind = 'SALE' AND quantity < 0 AND invoice_id IS NOT NULL AND transaction_id IS NULL AND request_id IS NULL)
  OR (kind = 'SALE_RETURN' AND quantity > 0 AND num_nonnulls(invoice_id, transaction_id) = 1 AND request_id IS NULL AND cans_per_bundle IS NULL)
  OR (kind = 'PURCHASE_RETURN' AND quantity < 0 AND transaction_id IS NOT NULL AND invoice_id IS NULL AND request_id IS NULL AND cans_per_bundle IS NULL)
  OR (kind IN ('PURCHASE','PRODUCTION','ADJUSTMENT','DAMAGE','REVERSAL')
    AND quantity <> 0 AND transaction_id IS NOT NULL AND invoice_id IS NULL AND request_id IS NULL AND cans_per_bundle IS NULL)
);

-- Party balances: what is owed is positive, credits and advances are negative.
-- Allocations are absent on purpose. They settle documents, not balances.
DROP VIEW party_entries;
CREATE VIEW party_entries AS
 SELECT id, customer_id, NULL::uuid AS supplier_id, date, coalesce(posted_at, created_at) AS created_at, 'INVOICE'::text AS kind,
   CASE WHEN reverses_id IS NULL THEN total ELSE -total END AS amount,
   ('INV-' || number) AS reference, notes FROM sale_invoices WHERE state = 'POSTED'
 UNION ALL
 SELECT r.id, i.customer_id, NULL::uuid, r.date, r.created_at, 'CUSTOMER_RECEIPT', -r.amount,
   ('REC-' || r.number), r.notes FROM sale_receipts r JOIN sale_invoices i ON i.id = r.invoice_id
 UNION ALL
 SELECT r.id, i.customer_id, NULL::uuid, r.reversed_on, coalesce(r.reversed_at, r.created_at), 'RECEIPT_REVERSAL', r.amount,
   ('REC-' || r.number), r.reversal_reason FROM sale_receipts r JOIN sale_invoices i ON i.id = r.invoice_id WHERE r.reversed_on IS NOT NULL
 UNION ALL
 SELECT id, customer_id, supplier_id, date, coalesce(posted_at, created_at), kind::text,
   (CASE WHEN kind IN ('CUSTOMER_PAYMENT','SUPPLIER_PAYMENT','SALE_RETURN','PURCHASE_RETURN','CUSTOMER_OPENING_CREDIT','SUPPLIER_OPENING_ADVANCE')
      THEN -amount ELSE amount END) * (CASE WHEN reverses_id IS NULL THEN 1 ELSE -1 END),
   (kind::text || '-' || number), notes
   FROM business_transactions WHERE state = 'POSTED' AND (customer_id IS NOT NULL OR supplier_id IS NOT NULL);

COMMIT;
