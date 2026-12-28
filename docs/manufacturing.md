# Materials, recycling and can production

What was confirmed by the business, how it is built, and what still waits for a decision. API details: `docs/api-changelog.md`.
Release steps: `docs/operations.md`.

## Rules in force

| Rule | Where it is enforced |
| --- | --- |
| Materials and finished products have separate stock. A purchase raises material stock only | Separate tables; the API refuses products on a bill (`LEGACY_PURCHASE`) |
| Six classifications: pure dana, recycled dana bought, recycled dana made here, scrap, colour, other. Names are free | Column on the material; fixed once it has history |
| One unit per material: kg, g, L, piece, bag, roll. Three decimals, never converted, never added across units | Fixed once used; reports give one row per material |
| Dana made here comes from recycling only and has no cost | The API refuses it on a bill |
| Recycling: scrap out, own dana in, both typed. No sale, payment or cash. The difference is shown nowhere as waste | One transaction; reversed as a whole |
| Pure and recycled cans are separate products with their own stock, price, cost and history | `variant` on the product. Cannot change once there is stock or a sale |
| Production uses pure dana **or** recycled dana, never both, and only for a product of that variant | API, and the trigger `production_matches_variant` |
| Bought and own recycled dana may be used together, each deducted from its own stock | One line for each; at most one material per dana type and one colour |
| Consumption is marked estimated or measured | `basis` on the line. Nothing is worked out automatically |
| Services on a bill are owed to the supplier like the rest, and are an expense on the bill date | Existing supplier ledger. Not to be entered again under Expenses |
| Standard cost is typed by hand and holds raw materials only | Unchanged. Purchased materials are not an expense, so nothing is counted twice |

Existing products are not classified. They can be sold; before one is produced somebody chooses "Made from" on it. A product whose
stock is really a mix of pure and recycled cans needs a second product ("Add the recycled version") and a stock adjustment on both.

## Waiting for a decision

**Bundles.** Nothing is built: invoices still count single cans. The CRM sold in bundles before it was changed to single units, and lines
from that time are still shown as bundles. Proposed:

1. Stock, production, damage and counts stay in single cans.
2. A product has its own cans per bundle, typed by hand. Pure and recycled may differ.
3. Invoices, prices and customer prices are per bundle. An invoice line keeps the bundle size it was sold with, so changing the product
   later does not change old invoices.
4. Stock goes down by bundles x cans per bundle. Returns are in whole bundles; damaged cans within one are counted in cans.
5. Reports show cans, with bundles beside them.

Needed: cans per bundle, whether it varies by product, whether returns can be loose cans, and whether prices are quoted per bundle or per can.

**Not built because it is not known yet:** recycling waste, a packaging workflow, material used outside production. Packaging can already be
kept as an "Other" material, and the lines and movements have room for new kinds.

## Existing hosted data: a choice, nothing done

The migrations keep every row either way.

| | A. Clean start (recommended if all of it is test data) | B. Keep the data |
| --- | --- | --- |
| Steps | Create a second, empty database. Migrate it, create the first account, enter products, materials, parties and opening balances. Point the API at it | Back up, migrate, classify products, count finished stock and materials on one day, enter differences as adjustments and materials as opening stock |
| Old data | The old database is left as it is, for reference | Stays in the books: old purchases remain in finished-stock history |
| Accounts and authenticators | Set up again | Kept |
| Risk | Low | Old test sales and purchases stay in profit and balances |
