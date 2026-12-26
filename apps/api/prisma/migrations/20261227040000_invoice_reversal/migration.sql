-- Bring invoice cancellation onto the same reversal mechanism as every other
-- business transaction: a posted invoice is reversed by inserting a new,
-- linked row (reverses_id) rather than mutating the original row's state.
-- A still-draft invoice continues to be cancelled in place (mirrors the
-- business_transactions draft-cancel branch).
BEGIN;

ALTER TABLE sale_invoices ADD COLUMN reverses_id uuid UNIQUE REFERENCES sale_invoices(id);

DROP VIEW party_entries;
CREATE VIEW party_entries AS
 SELECT id, customer_id, NULL::uuid AS supplier_id, date, created_at, 'INVOICE'::text AS kind,
   CASE WHEN reverses_id IS NULL THEN total ELSE -total END AS amount,
   ('INV-' || number) AS reference, notes FROM sale_invoices WHERE state = 'POSTED'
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
