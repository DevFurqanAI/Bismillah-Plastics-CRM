-- Sales and finished-goods inventory foundation. No existing data is deleted.
CREATE TABLE customer_prices (
 customer_id uuid NOT NULL REFERENCES customers(id) ON DELETE RESTRICT ON UPDATE CASCADE,
 product_id uuid NOT NULL REFERENCES products(id) ON DELETE RESTRICT ON UPDATE CASCADE,
 rate numeric(14,2) NOT NULL CHECK(rate>0), revision integer NOT NULL DEFAULT 1 CHECK(revision>0),
 updated_at timestamptz(3) NOT NULL, PRIMARY KEY(customer_id,product_id)
);
CREATE INDEX customer_prices_product_id_idx ON customer_prices(product_id);
CREATE TABLE finished_stock (
 product_id uuid PRIMARY KEY REFERENCES products(id) ON DELETE RESTRICT ON UPDATE CASCADE,
 bundles integer NOT NULL DEFAULT 0 CHECK(bundles>=0), cans_per_bundle integer NOT NULL CHECK(cans_per_bundle>0)
);
CREATE TABLE sale_invoices (
 id uuid PRIMARY KEY, number serial NOT NULL UNIQUE, request_id uuid NOT NULL UNIQUE,
 customer_id uuid NOT NULL REFERENCES customers(id) ON DELETE RESTRICT ON UPDATE CASCADE,
 customer_code varchar(40) NOT NULL, customer_name varchar(160) NOT NULL, date date NOT NULL,
 total numeric(14,2) NOT NULL CHECK(total>0), received numeric(14,2) NOT NULL DEFAULT 0 CHECK(received>=0 AND received<=total),
 notes varchar(500) NOT NULL DEFAULT '', actor_id uuid NOT NULL, created_at timestamptz(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX sale_invoices_customer_id_date_idx ON sale_invoices(customer_id,date);
CREATE TABLE sale_lines (
 id uuid PRIMARY KEY, invoice_id uuid NOT NULL REFERENCES sale_invoices(id) ON DELETE RESTRICT ON UPDATE CASCADE,
 product_id uuid NOT NULL REFERENCES products(id) ON DELETE RESTRICT ON UPDATE CASCADE,
 product_code varchar(40) NOT NULL, product_name varchar(160) NOT NULL,
 cans_per_bundle integer NOT NULL CHECK(cans_per_bundle>0), bundles integer NOT NULL CHECK(bundles>0),
 rate numeric(14,2) NOT NULL CHECK(rate>0), total numeric(14,2) NOT NULL CHECK(total=rate*bundles), UNIQUE(invoice_id,product_id)
);
CREATE INDEX sale_lines_product_id_idx ON sale_lines(product_id);
CREATE TABLE sale_receipts (
 id uuid PRIMARY KEY, number serial NOT NULL UNIQUE, request_id uuid NOT NULL UNIQUE,
 invoice_id uuid NOT NULL REFERENCES sale_invoices(id) ON DELETE RESTRICT ON UPDATE CASCADE,
 date date NOT NULL, amount numeric(14,2) NOT NULL CHECK(amount>0), method varchar(8) NOT NULL CHECK(method IN ('CASH','BANK')),
 notes varchar(500) NOT NULL DEFAULT '', actor_id uuid NOT NULL, created_at timestamptz(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX sale_receipts_invoice_id_date_idx ON sale_receipts(invoice_id,date);
CREATE TABLE stock_movements (
 id uuid PRIMARY KEY, product_id uuid NOT NULL REFERENCES products(id) ON DELETE RESTRICT ON UPDATE CASCADE,
 invoice_id uuid REFERENCES sale_invoices(id) ON DELETE RESTRICT ON UPDATE CASCADE, request_id uuid UNIQUE,
 date date NOT NULL, kind varchar(16) NOT NULL, bundles integer NOT NULL, cans_per_bundle integer NOT NULL CHECK(cans_per_bundle>0),
 notes varchar(500) NOT NULL DEFAULT '', actor_id uuid NOT NULL, created_at timestamptz(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
 CHECK((kind='OPENING' AND bundles>0 AND invoice_id IS NULL AND request_id IS NOT NULL) OR (kind='SALE' AND bundles<0 AND invoice_id IS NOT NULL AND request_id IS NULL))
);
CREATE INDEX stock_movements_product_id_date_idx ON stock_movements(product_id,date);
CREATE INDEX stock_movements_invoice_id_idx ON stock_movements(invoice_id);
CREATE UNIQUE INDEX stock_one_opening_per_product ON stock_movements(product_id) WHERE kind='OPENING';
CREATE TABLE sales_requests (
 id uuid PRIMARY KEY, kind varchar(16) NOT NULL CHECK(kind IN ('OPENING','INVOICE','RECEIPT')), fingerprint char(64) NOT NULL,
 actor_id uuid NOT NULL, result_id uuid NOT NULL, created_at timestamptz(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
