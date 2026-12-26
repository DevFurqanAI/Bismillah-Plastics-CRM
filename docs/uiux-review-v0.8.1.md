# Bismillah Plastics CRM 0.8.1 UI and interaction review

This development build updates the v0.8.0 development source. The existing official emblem, React and Vite frontend, PostgreSQL schema, authentication and business posting rules remain the foundation of the application.

## Comparison and implementation

| Area | Kizz reference | Bismillah implementation |
| --- | --- | --- |
| Theme and shell | `tailwind.config.ts`, `src/app/globals.css`, dashboard layout, sidebar and page transition | Replaced the layered CSS with a single set of theme tokens and primitives. The workspace uses a compact top bar, sticky collapsible sidebar, mobile navigation drawer, restrained elevation, dense navigation, and reduced-motion-aware route transitions. The existing emblem and green palette carry the Bismillah identity. |
| Search and selection | `search-input.tsx`, `filter-bar.tsx`, command palette and customer listing | Combined record search and selection in one labelled combobox used for current master and register fields. Results are server-paginated and debounced. A detail request resolves a preselected ID. Arrow keys, Enter, Escape, click-outside, retry and optional clearing work from the same control. The workspace palette explicitly searches pages. |
| Lists and records | Customer list and detail, sales, purchasing, payment and financial list implementations, `pagination.tsx`, `sort-header.tsx` | Record rows have a real detail link, enlarged pointer target, linked source documents where available, and separate action controls. Numerical columns align right. Compact mobile cards keep record identity prominent. Server sorting is available on designated columns and chronological ledger balances keep their original ordering. |
| Dates and filtering | `date-range-filter.tsx`, `range-filter.tsx`, `amount-range-filter.tsx` | Shared date presets and date inputs are used on sales, transactions and ledger views. Transaction lists expose minimum and maximum PKR filters where the records have monetary amounts. Clear filters and page reset follow the selected view. Shareable search parameters carry selections, dates, pages and view options. |
| Return navigation | Contextual back actions and record drill-down in Kizz detail pages | Workspace navigation records internal origins. Browser Back and the app action restore the original view and focus after its rows are available. The same mechanism handles a ledger, source document, payment and reversal chain. A direct link uses its module fallback. Scroll positions, open sections and record identifiers live only in session memory. No record datasets or credentials are stored for restoration. |
| Dashboard and charts | Dashboard financial hero, secondary KPI cards, sparklines and charts | Added a dominant standard-cost profit hero, supporting KPIs, real-data sparklines, date drill-down and links into receivables, payables and low-stock products. Incomplete costs retain an unavailable estimate and the chart does not invent entries for unrecorded days. |
| Forms and feedback | `states.tsx`, `toast.tsx`, `confirm.tsx`, document and financial pages | Styled primary, secondary, ghost and danger actions, consistent field treatment, skeleton/error/empty states, confirmed-save toasts and contextual dialogs. Reversal reasons stay alongside their dates and the form keeps its existing idempotency key on uncertain saves. Major forms prompt before discarding edits through their Back or Cancel action. |
| Printed records | Business detail and financial report presentation | Retained business identity, emblem, posting figures and print scope. Updated spacing, document hierarchy and responsive table rules. Workspace controls are excluded from print. |

## Backend surface

Three existing read operations accept additional validated filters. The API uses the same authorization rules, source records and response envelopes.

- ERP transaction list accepts date, reference-number and amount sorting, plus minimum and maximum PKR.
- Invoice and receipt lists accept date, document-number and amount sorting.
- Inventory list accepts product name search, activity status and name sort direction.

No database migrations, dependency upgrades or write-path changes were required. The unused initial foundation page and its web-only health helper were removed.

## Current limits

- Return state is kept for entries visited in the current workspace session. Direct links and page reloads use the URL and module fallback. Browser Back preserves URL filters. The dirty-form prompt applies to major forms using in-app Back or Cancel and to tab unload, not to arbitrary browser history or every inline editor.
- The palette searches permitted pages. Association-only sales receipts and supplier payments remain contextual actions on their invoice or bill. There is no separate reassignment workflow.
- Some reports link to a related product detail when a per-product list view is unavailable, including sales by product. Audit rows and informational document lines have no click target. Sorting is available where the read API supports it. Ledger running balances stay chronological.
- Verification uses Chromium and PostgreSQL 18 on Linux. Windows acceptance, assistive technology testing on Safari and Firefox, and exhaustive permutations across every form remain open.
