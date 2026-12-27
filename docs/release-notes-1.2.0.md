# Release notes 1.2.0 (draft)

**Draft. Nothing has been released, tagged or deployed.** The code calls itself 1.2.0-dev.1. Evidence: `remediation.md`. How to deploy: `operations.md`.

## New

- **Allocate** a customer or supplier payment, a credit or an advance to the invoices and bills it pays, in parts, and undo it with a reason.
- **Return part** of an invoice or bill. Broken units stay out of stock. The value lowers what is owed; the rest is refunded or kept as credit.
- **Opening balances both ways**: customers in credit, suppliers paid in advance, and dated corrections to an account's opening.
- **Damage counts as a loss** at the product's cost on that day. Where no cost was saved, one can be supplied later, with a reason and a record of who did it.
- **Documents keep their details**: business and party name, address and contact as they were when issued.
- **Unconfirmed entries**: if the connection drops while saving, the entry is kept and finished later, without being recorded twice.
- Phone: receipts, customer prices, opening stock, account security, new users, search in every list.
- Web: search and status filters, consistent exports, a question before leaving a half-filled form, a list of signed-in devices.

## Figures that will differ

- Net profit is now after damage. It is "unavailable" for a period in which damage has no known cost, until the cost is supplied.
- Product sales are shown after invoice discounts and charges, so they add up to the invoices.
- Balances and stock in a report are those of its last day, not of today.
- Reversed invoices no longer count as unpaid.
- Statements name vouchers by the number printed on them.

Profit remains an estimate. Cost is the standard cost typed on each product, not an average or FIFO cost.

## Security

- Sign-in limits per account and address; temporary passwords must be replaced; phone sessions end after 90 days; sessions can be ended one by one.
- Access is checked again at the moment a posting is written.
- Production does not start without a valid MFA key.

## Database

Four migrations, forward only. They change no existing figure. Old payments are all unallocated, old damage has no cost, and old documents
have no saved details; nothing was guessed. The invoice table is rewritten once, so deploy when nobody is posting.

## Compatibility

- Order: backup, migrations, API, web, then every phone.
- Phone apps 1.0 and 1.1 and open browser tabs work until the first allocation, return, refund, new opening or damage with a cost. Then they show no
  business data until updated or reloaded. Lowest phone version from then on: **1.2.0**.
- An app that is signed in stays signed in when 1.2 is installed over it.

## Going back

Possible without loss only until the first of those records. After that, fix forward, or restore the backup and lose everything entered since.
The previous API on such a database shows wrong profit and lets a settled invoice be cancelled. Do not start it.

## Known limits

- One API instance. Postings are written one at a time. On a PC that gave 41 a second with 1,000 invoices, 20 with 20,000 and 12 with 50,000. The
  dashboard slows too, to about 0.7 seconds for a month at 50,000. See `remediation.md`.
- An invoice receipt and a general customer payment are both numbered `REC-`, from separate series, so two different papers can carry the same number.
  Their titles differ. This was so before.
- An allocation removed today still counts in reports up to yesterday, and a refund may not be dated before the credit it comes from,
  or before an allocation from it was removed.
- The phone's invoice list has no date range. No offline mode, no iOS build.
- Android 7.0 or later. Tried on an emulator only, not on a physical phone. Firefox and Safari have not been tested.
