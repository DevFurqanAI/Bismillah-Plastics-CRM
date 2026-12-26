# Manual acceptance checklist

Use the isolated development installation. Start with an empty test database or take a checkpoint you can restore independently.

- [ ] Bootstrap a Super Admin. Confirm a correct password opens an MFA challenge but cannot access the workspace by itself. Enroll an authenticator, sign out, verify a fresh code and create recovery codes. Change the password and verify a fresh login.
- [ ] Add a product by name, set an optional unit cost and low-stock threshold, edit it and deactivate/reactivate it. Confirm product search and movement history.
- [ ] Add a customer and supplier by name. Record opening balances from their ledger pages, filter each ledger and confirm its running balance. Confirm a customer-specific price can be used on an invoice.
- [ ] Create a cash account with PKR 1,000 and a bank account with PKR 0. Transfer PKR 100 and confirm both statements reflect equal and opposite movements with no operating revenue or expense.
- [ ] Save a multi-line purchase bill as a draft. Confirm stock and payable are unchanged. Receive the bill with a discount, charge and partial payment. Confirm quantities, purchase rates, supplier payable and cash withdrawal.
- [ ] Pay part of a purchase bill, record a general vendor payment, and print a voucher. Verify overpayment on an individual bill is rejected and a general payment can create an advance.
- [ ] Save a multi-line sales invoice as a draft. Confirm that it reserves no stock and creates no receivable. Issue with a partial payment. Confirm stock deduction, line snapshots, remaining amount and cash receipt.
- [ ] Post an invoice-associated payment and a general customer payment. Confirm the general amount changes the customer balance independently of the individual invoice. Print the receipt and statement.
- [ ] Try posting quantity above stock or withdrawing above the account balance. Confirm both are rejected without any partial posting. Reverse invoice receipts before cancelling the issued invoice. Check the original, stock return and posted account and ledger effects.
- [ ] Add an employee and use the employee in production. Confirm the stock increase and employee report. Post damage and a separate adjustment. Reverse production and confirm sufficient stock is required.
- [ ] Create an expense category and post an expense paid from cash. Filter by category, print the document and reverse it. Reconcile the cash balance.
- [ ] Change dashboard date scopes. Compare posted sales, purchases and expenses with their source documents. Issue an invoice for a product without cost and confirm the period profitability estimate becomes unavailable.
- [ ] Compare sales by customer, purchase by supplier, and production breakdowns. Date-filter a ledger, download CSV and Excel, and verify all filtered rows match the source. Print a financial summary with the emblem and contact details.
- [ ] Confirm the sidebar collapses on desktop, the menu works on mobile, and Ctrl+K searches permitted pages. Check no attendance or payroll links are present.
- [ ] Sign in as an Owner and confirm Administration and its API are inaccessible. As Super Admin, create an authorized user, change the role or status, and verify affected sessions are revoked. Inspect audit history and confirm the UI never displays stored passwords or MFA secrets.
