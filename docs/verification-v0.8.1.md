# 0.8.1 UI update verification

Build under test is **0.8.1-dev.1**. Verification used Node.js 24.22.3, npm 11.19.1, isolated PostgreSQL 18, and Linux headless Chromium. The repository declares npm 11.21.3 or later. Installed dependencies came from the existing lockfile with the Cloud environment’s engine gate override. No new dependencies were added.

| Check | Result |
| --- | --- |
| TypeScript and production bundles | Frontend and API passed |
| `npm run check` | 28 API tests and 19 frontend tests passed |
| `npm run auth:test:db` | 9 PostgreSQL integration tests passed, including the transaction listing amount filter |
| `npm run db:test` | 1 database probe passed |
| `npm run db:status` | Existing 10 migrations are current |
| Dependency audit | 0 reported vulnerabilities |
| Browser state restoration | Searched Customers, applied status and descending name sort, moved to page 2 at 10 rows per page, and opened a record from an ordinary table cell. Application Back and browser Back returned to the same URL, filters, row, keyboard focus and scroll offset. An overflowing table fixture restored its 160 px horizontal offset. The nested Edit action opened the editor directly and the discard dialog returned to the list. |
| Browser combobox behavior | Covered preselected customer names, optional clearing, required selection, debounced lookup, a forced network failure and retry, no-results feedback, a second product results page, keyboard selection and Escape. |
| Posting and exports | Created and received a real purchase draft, issued an invoice, followed the customer ledger to the invoice and back, and downloaded CSV and Excel purchase exports with actual test data. Chromium print emulation hid the workspace and showed the branded document. |
| Responsive browser QA | Dashboard, Products, Customers, Invoices, invoice creation, Purchases, Payments, Inventory, Production, Employees, Accounts, Expenses, Ledgers, Reports, Administration, Settings and Account security loaded at 390 px, 768 px and 1440 px without browser errors or viewport overflow. Desktop and mobile dashboard screenshots were inspected. |
| Archive integrity | Both source archives were reopened and checked. The incremental overlay plus two documented deletions reproduces the full source. All 10 migration files match the supplied v0.8.0 development build byte for byte. |

Browser checks used synthetic account and operational records in the Cloud test environment. Fixtures, screenshots and credentials are excluded from the source archives. Windows acceptance and the accessibility and scope limits documented in the [comparative review](uiux-review-v0.8.1.md) remain open.
