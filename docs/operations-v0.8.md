# Business rules and current scope

## Workflows

MS Prime Plastic informed the draft-to-post lifecycle, supplier bills and payments, opening balances, reversals, and source document structure. The web workspace uses Kizz-inspired grouped navigation, period controls, compact financial cards and real-data charts. Bismillah's official emblem is used for the workspace and documents.

- Products are counted as whole units. Customers, suppliers, products and employees can be entered by name. Product rates, optional sizes, direct unit costs and low-stock thresholds are independent inputs.
- Issue a draft invoice to reduce stock. Receive a draft purchase bill to increase stock. Issue and receive can also happen directly from the new document form. Both support several products, a discount, additional charges and an optional immediate payment. Posted lines retain the name, rate, quantity and total used in the document.
- Invoice receipts and bill payments can be partial. A payment allocated to a document is capped at its outstanding amount. General account payments are independent entries and can produce customer credit or supplier advances. They reduce party balances without allocating themselves to an individual invoice or bill.
- Reverse document payments before cancelling a posted sale or reversing a purchase. Cancelling a sale returns all its issued stock. Reversing a purchase removes the received stock and fails if quantities are unavailable. Correction of a posted document uses a full reversal and a replacement document. The original and reversal dates remain visible in financial reports.
- Production adds product quantities and can associate one employee with each record. Use separate records for different products or employees. Stock adjustments and damage postings require reasons. Opening stock is entered once per product.
- Cash and bank balances are derived from opening entries and postings. Transfers create two account entries in one transaction. Balances cannot close below zero on any affected business date. The system uses end-of-day balances for this check, so intraday ordering does not determine whether a backdated cash movement is allowed. Stock postings reject dates before a later movement for the same product.
- Use owner contributions and withdrawals for capital movements. Use customizable expense categories for operating expenses and paid wages. Expenses and supplier payments post independently without duplicating costs.
- Ledger signs show increases and decreases in the selected balance. A positive supplier balance is a payable; a negative supplier balance is an advance. A positive customer balance is a receivable; a negative customer balance is a credit. Bank and cash statements show money in and out. Statement printing prints the selected page. CSV and Excel export the entire selected filter in supported lists.
- An opening customer or supplier balance is entered from its ledger. It can be reversed from the linked ledger entry, but the original opening slot remains consumed. Use an appropriate corrective posting for further changes. For routine processing, record only outstanding opening amounts as receivables or payables.

## Report calculations

All authoritative currency calculations use integer minor units or PostgreSQL decimals. Dates use the `Asia/Karachi` business day with separate UTC creation timestamps.

Sales and purchases use posted document totals net of reversals. Cash flow uses account postings and excludes opening balances and internal transfers. Operating expenses come from expense postings. Supplier payments do not duplicate purchases, and customer receipts do not duplicate sales. Owner movements appear in cash flow and stay outside operating profit.

The application uses optional **direct standard unit cost** maintained per product. Enter a supportable cost for purchased or manufactured items before issuing a sale. Use direct costs outside the operating expenses recorded in the app so the same cost is not counted twice. The applicable standard cost is snapshotted on each line when issued and reused on cancellation. Inventory valuation estimates multiply current quantities by current entered standard costs. Purchase rates remain in bill history. They do not automatically change standard cost. These are management estimates rather than actual lot costing or a manufacturing cost ledger. If any sale or reversal in a period lacks a snapshotted cost, COGS and gross/net profit for that period are unavailable. If an in-stock product has no entered unit cost, the dashboard does not report a total stock valuation.

## Upgrade behavior

New quantities are unit quantities. Existing bundle availability, if any, is converted using each stock record's stored package size after validating that its historical movement sum reconciles. Historical bundle invoices and movements display their original quantity and package size. Existing customer agreement rates are archived as bundle rates and require new per-unit rates. Older receipts remain in customer balances. They are not inferred into new cash or bank accounts because historical records did not name an account. Start new accounts with confirmed balances. The supplied release assumption is an empty local business database.

## Development limits

- Returns and corrections use full document reversal. Line-level partial returns, unapplied-credit allocation, and editing a saved draft in place are not included. Cancel a draft and create a replacement.
- General supplier and customer opening entry corrections are limited to the available reversal flows. Account opening values are fixed after creation. Use traceable supported account postings for later changes.
- CSV and native XLSX are available on operational transaction lists, statements and analytical breakdowns. Some views, including invoice receipts and stock movements, have only on-screen tables and printable document details where applicable. Statement printing is paged.
- The ledger and account mechanism is designed for the included business workflows. The build does not include a formal general ledger, configurable chart of accounts, or independently reconciled accounting close.
- Windows acceptance, broad browser compatibility, deployment setup, large-volume testing and production hardening are outside the verification performed here.
