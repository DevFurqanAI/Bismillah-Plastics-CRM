-- Forward-only. Adds columns, corrects ledger chronology and strengthens
-- integrity rules. No existing row is changed.
BEGIN;

-- SEC-05: a password chosen by an administrator only opens the change-password
-- step. Existing accounts are left alone.
ALTER TABLE app_users ADD COLUMN must_change_password boolean NOT NULL DEFAULT false;

-- FIN-09: when a receipt was reversed. Null for reversals recorded before this
-- column existed; that moment was never stored and is not invented here.
ALTER TABLE sale_receipts ADD COLUMN reversed_at timestamptz(3);

-- MOB-01: lets a client ask what became of a submission whose reply was lost.
ALTER TABLE erp_requests ADD COLUMN action varchar(40);

-- FIN-08: a wrong opening balance is corrected by reversing it and recording
-- the right one, which these indexes made impossible: they counted a reversed
-- opening as still present. The posting service enforces one effective opening
-- per party while holding the posting lock.
DROP INDEX customer_one_opening;
DROP INDEX supplier_one_opening;

-- FIN-09: within a business date, order events by when they were posted. Rows
-- without a posting or reversal time fall back to their creation time.
DROP VIEW account_entries;
CREATE VIEW account_entries AS
 SELECT id, id AS account_id, opening_date AS date, created_at, 'OPENING'::text AS kind, opening_balance AS amount,
   ''::text AS reference, ''::text AS notes, actor_id FROM payment_accounts
 UNION ALL
 SELECT id, incoming_id, date, coalesce(posted_at, created_at), kind::text, CASE WHEN reverses_id IS NULL THEN amount ELSE -amount END, reference, notes, actor_id
   FROM business_transactions WHERE state = 'POSTED' AND incoming_id IS NOT NULL
 UNION ALL
 SELECT id, outgoing_id, date, coalesce(posted_at, created_at), kind::text, CASE WHEN reverses_id IS NULL THEN -amount ELSE amount END, reference, notes, actor_id
   FROM business_transactions WHERE state = 'POSTED' AND outgoing_id IS NOT NULL
 UNION ALL
 SELECT id, account_id, date, created_at, 'CUSTOMER_RECEIPT', amount, reference, notes, actor_id
   FROM sale_receipts WHERE account_id IS NOT NULL
 UNION ALL
 SELECT id, account_id, reversed_on, coalesce(reversed_at, created_at), 'RECEIPT_REVERSAL', -amount, reference, reversal_reason, reversed_by
   FROM sale_receipts WHERE account_id IS NOT NULL AND reversed_on IS NOT NULL;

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
   (CASE WHEN kind IN ('CUSTOMER_PAYMENT','SUPPLIER_PAYMENT') THEN -amount ELSE amount END)
      * (CASE WHEN reverses_id IS NULL THEN 1 ELSE -1 END),
   (kind::text || '-' || number), notes
   FROM business_transactions WHERE state = 'POSTED' AND (customer_id IS NOT NULL OR supplier_id IS NOT NULL);

-- DB-03. NOT VALID enforces each rule for every new or changed row without
-- failing the deployment over a historical one. To check history as well, run
-- ALTER TABLE ... VALIDATE CONSTRAINT ... after reviewing any violations.
ALTER TABLE sale_invoices ADD CONSTRAINT sale_invoice_reversal_shape CHECK (
  reverses_id IS NULL OR (reverses_id <> id AND state = 'POSTED' AND received = 0)
) NOT VALID;
ALTER TABLE sale_receipts ADD CONSTRAINT sale_receipt_reversal_shape CHECK (
  (reversed_on IS NULL AND reversed_by IS NULL AND reversed_at IS NULL)
  OR (reversed_on >= date AND reversed_by IS NOT NULL AND reversal_reason IS NOT NULL)
) NOT VALID;
ALTER TABLE business_transactions ADD CONSTRAINT business_reversal_shape CHECK (
  reverses_id IS NULL OR (reverses_id <> id AND state = 'POSTED')
) NOT VALID;
ALTER TABLE business_transactions ADD CONSTRAINT business_draft_kind CHECK (state = 'POSTED' OR kind = 'PURCHASE') NOT VALID;
ALTER TABLE business_transactions ADD CONSTRAINT business_kind_shape CHECK (
  CASE kind
    WHEN 'PURCHASE' THEN supplier_id IS NOT NULL AND incoming_id IS NULL AND outgoing_id IS NULL AND bill_id IS NULL
    WHEN 'SUPPLIER_PAYMENT' THEN supplier_id IS NOT NULL AND outgoing_id IS NOT NULL AND incoming_id IS NULL AND amount > 0
    WHEN 'CUSTOMER_PAYMENT' THEN customer_id IS NOT NULL AND incoming_id IS NOT NULL AND outgoing_id IS NULL AND amount > 0
    WHEN 'SUPPLIER_OPENING' THEN supplier_id IS NOT NULL AND incoming_id IS NULL AND outgoing_id IS NULL AND amount > 0
    WHEN 'CUSTOMER_OPENING' THEN customer_id IS NOT NULL AND incoming_id IS NULL AND outgoing_id IS NULL AND amount > 0
    WHEN 'EXPENSE' THEN category_id IS NOT NULL AND outgoing_id IS NOT NULL AND incoming_id IS NULL AND amount > 0
    WHEN 'CONTRIBUTION' THEN incoming_id IS NOT NULL AND outgoing_id IS NULL AND amount > 0
    WHEN 'WITHDRAWAL' THEN outgoing_id IS NOT NULL AND incoming_id IS NULL AND amount > 0
    WHEN 'TRANSFER' THEN incoming_id IS NOT NULL AND outgoing_id IS NOT NULL AND amount > 0
    ELSE incoming_id IS NULL AND outgoing_id IS NULL AND amount = 0
  END
) NOT VALID;

COMMIT;
