# Changelog

## 1.2.0-dev.1 — materials and manufacturing

Rules, open decisions and the choice about existing data: `docs/manufacturing.md`.

- Materials (dana, scrap, colour and others) have their own stock, units, history, counts, corrections and report, apart from finished products.
- Purchase bills hold materials and services. They no longer raise finished stock. Old bills stay readable, returnable and reversible.
- Recycling turns scrap into the factory's own recycled dana in one entry.
- Pure and recycled cans are separate products. Production records the dana and colour used, and refuses pure and recycled dana together or for the wrong product.
- Products are found by capacity however it is written (`5L`, `5 l`), on both clients.
- Three migrations, `20261228000000` to `20261228020000`. They change no existing row. Older phone apps and open tabs are asked to update once the first material exists.
- Sales are still in single cans; bundles wait for a decision.

## 1.2.0-dev.1 — review of 28 December

Findings, open decisions and results: `docs/review-2026-12-28.md`.

- Phone: filters, sorting and dates on lists; periods of any length; PDF and CSV through the share sheet; a financial summary; owner contributions and withdrawals under Accounts.
- Creating an employee or expense category again after a lost answer makes one record.
- Both clients say so when a device cannot store an unconfirmed entry, instead of promising to keep it.
- The activity history now covers master records, customer prices, new accounts and sign-ins.
- `npm run auth:recover-admin` lets a sole Super Admin back in, from the server only.
- Both clients: "Yesterday". Phone: an unpaid bill reads "Unpaid", as on the web.
- No migration. Deploy the API first.

## 1.2.0-dev.1 — maintenance

- Phone: leaving a customer, supplier, product, account, employee or category form, or the settings, with unsaved changes asks first.
- Discarding an unconfirmed entry, on both clients, now makes the server refuse it for good, so it cannot be recorded after being entered again.
- Creating a customer, supplier or product whose answer was lost is, on both clients, retried as the same request and makes one record.
- No migration. Deploy the API first.

## 1.2.0-dev.1 — remediation

Details, evidence and definitions: `docs/remediation.md`. API differences: `docs/api-changelog.md`.

- Payments can no longer land on reversed invoices, and a save whose answer was lost is finished with the same key on both
  clients, even after closing the app or reloading the page.
- Reports count only open documents, show balances as of the end date, and reconcile product sales with invoices.
- Sign-in: stricter credential checks and limits, a 90-day end to phone sessions, a device list, and temporary passwords
  that must be replaced.
- Phone: receipts, customer prices, opening stock, paying a chosen bill, account security and new users; complete lists.
- Web: search and status filters, a question before leaving a half-filled form, consistent exports, change password.
- General payments and credits can be allocated to chosen invoices and bills, and the allocation removed again.
- Part of an invoice or bill can be returned, with damaged goods kept out of stock and the excess refunded or kept as credit.
- Damaged stock is an inventory loss at its standard cost and lowers estimated net profit. Damage recorded without a cost can be
  given one later, with a reason; the original entry stays as it was.
- Older phone apps and open browser tabs are asked to update once the books hold records they would misstate.
- Statements name the voucher number printed on the paper (`REC-16`).
- Opening credits, advances and account corrections. New documents keep the names and addresses they were issued with.
- Four migrations, `20261227070000` to `20261227100000`. They change no existing value. Once returns or allocations are
  used, the previous API must not be started again (`docs/operations.md`). Deploy the API before the web app.
- `MFA_ENCRYPTION_KEY` is now required for production to start; `TRUST_PROXY_HOPS` must be
  measured on the host (`docs/operations.md`).

## 0.8.2-dev.1 — backend stabilization and mobile readiness

- Unified invoice reversal with the business-transaction reversal model: a posted invoice is now
  reversed by inserting a linked row (`reversesId`) instead of mutating the original in place, and
  the `party_entries` view uses one generic sign-flip rule. Draft cancellation is unchanged.
- Fixed dashboard and report SQL that still assumed the old cancellation model, which would have
  double-counted sales and suppressed COGS for any period containing a reversed invoice.
- Purchase bill `outstanding` and `status` are now computed server-side instead of in the browser,
  so a native client does not reimplement payment arithmetic.
- Added native (Flutter) authentication: bearer tokens alongside the existing web session cookie,
  a `clientType` on sessions, 30-day renewable native sessions with `POST /auth/session/renew`, and
  a CSRF exemption scoped to clients sending `X-BP-Client: native`. Web authentication, mandatory
  MFA and web CSRF protection are unchanged.
- Documented every endpoint in OpenAPI 3.1 with request schemas derived from the same Zod schemas
  used for validation, documented query parameters, and a standard error envelope. Exported as
  `openapi-v1.json` via `npm run openapi:export`, guarded by a contract test that fails if the
  committed file drifts from the implementation.
- Added the Flutter mobile integration guide with request and response examples captured from a
  live server.
- Dropped dead schema: the unused `SalesRequest` model and the legacy code, material, bundle and
  piecework columns left over from the pre-v0.8 model.
- Expanded tests: pure-function and HTTP coverage for the ERP module, register update and
  optimistic-concurrency paths, all seven report breakdown groupings cross-checked against ledger
  balances, native authentication end to end, and API contract tests. 64 automated tests pass:
  35 backend unit, 19 frontend, and 10 live PostgreSQL integration tests.
- Four additive migrations. Production configuration remains out of scope.

## 0.8.1-dev.1

- Replaced two-field record selectors with a searchable, keyboard-operated combobox.
- Added full-row record navigation, contextual actions, responsive list cards, and restoration of filter, pagination, sort, scroll and row-focus state.
- Rebuilt the shared workspace styling, financial hero, action hierarchy, date and search controls, loading states, notifications and confirmation dialogs.
- Added narrowly scoped read filters and sorts, plus navigation-state and integration regression coverage.
- Retained the v0.8.0 schema, migrations and transaction posting behavior. See the UI review for detailed limitations.

## 0.8.0-dev.1

- Replaced required master-record codes, product material classification, packaging units and piecework rates in active business workflows with names, unit quantities and unit prices.
- Added draft and posted sales and purchases, discounts, additional charges, account-linked payments, opening party balances and controlled reversals.
- Added employees, production, inventory adjustments and damage, cash and bank accounts, owner movements, transfers, expenses and categories.
- Added SQL-derived ledger and account balances, dashboard charts, financial estimates, filtered CSV and Excel exports, and branded printable documents.
- Reworked the workspace with a responsive grouped sidebar, command palette, profile access, period controls and reusable transaction forms.
- Added role-restricted user administration, password change with password and fresh MFA verification, session revocation and administrative audit history.
- Added three migrations and live PostgreSQL tests. Preserved the seven existing migrations and the existing account/MFA data model.
- Development scope includes full reversals and direct standard-cost estimates. See the installation, verification and limitations documents for evaluation.

# v0.7.0 — B.4/B.5 sales, pricing and stock candidate

- Add customer prices, finished stock, movements, invoices, lines, receipts and idempotency records with additive migration.
- Post invoices and opening stock atomically with server-side validation, exact PKR arithmetic, stock locks, snapshots and safe same-key replay. Post invoice-linked receipts and query customer ledgers with running balances.
- Add connected sales, price, ledger and stock pages, print view, permission-aware routes and tests. No new dependencies. Local compilation and PostgreSQL verification pending.

# v0.6.0 — A.7/A.8 + B.1–B.3 business master data candidate

- Add separate PostgreSQL product, customer and supplier tables, unique normalized codes, exact PKR piecework rate, fixed cans per bundle, contact fields and status.
- Add authenticated list/detail/create/update/status APIs with strict validation, search, filtering, stable pagination, explicit read/write permissions and optimistic revision checks.
- Activate three business modules with full-page create/view/edit forms, status confirmation, shared server-paginated tables, responsive layout, error/empty/loading states and navigation.
- Add isolated PostgreSQL, HTTP, validation and frontend regression tests. Preserve authentication behavior and existing migrations. No new dependencies. Pending local verification.

# v0.4.5 — A.5.8 authentication closure candidate

- Serialize MFA cancellation with account-level challenge transitions; separate unconfirmed logout from session verification in the UI.
- Add HTTP, isolated PostgreSQL and frontend session restoration regression checks. No new dependencies or migrations.
- Defer Google Sign-In and trusted devices; document local verification and production security gates. Pending local verification.

# v0.4.5-recovery.1 — A.5.5 recovery candidate

- Single-use recovery codes, authenticated regeneration, restricted authenticator replacement, session rotation and tests.
- No new dependencies. One additive migration. Pending local verification.

# v0.4.2 — A.5.3 candidate

- Global fail-closed controller access guard, role and permission registry, current identity decorator, and trusted-origin checks for unsafe controller methods.
- Real self-permissions and Super Admin account summary endpoints; isolated authorization tests.
- Preserve existing session contracts, migrations, dependencies and installation-script approvals. Pending local verification.

# v0.4.1 — A.5.2

- Local password login, current user and logout; hashed PostgreSQL sessions, expiry, origin checks and bounded login attempts.
- Preserve existing users, migrations and dependencies.

# 0.2.0 — Stage A.3
- Dedicated PostgreSQL development database; Prisma 7.10.1 with PostgreSQL adapter.
- Foundation probe migration, database lifecycle, truthful readiness and live persistence test.
- Updated frontend status, no business records, no authentication yet.
- New dependencies require root npm install; retain the locally generated lockfile.
- No file deletions; no real .env or lockfile included. Local build, audit and DB test pending.

# 0.1.0 — Stage A.2
Initial fresh repository. All archive files are new; no deletes or migrations. No dependency installation performed in authoring environment. See README and docs for local verification and next gate.


## 0.3.0 — Stage A.4 candidate (2026-12-25)
- Preserve verified v0.2.0 dependency overrides and pin direct baseline versions. Raise npm minimum to 11.21.3.
- Add local configuration checks, request IDs, JSON completion logs, sanitized errors, Helmet, CORS, OpenAPI JSON, reusable Zod validation, pagination, money and business-date utilities.
- Add infrastructure tests and optional backend watch workflow. Health response and database schema unchanged.
- Pending local dependency install, audit, build, regression and integration verification. No auth, Swagger UI or production deployment yet.

## 0.4.0 — Stage A.5.1 candidate (2026-12-25)
- Add account identities, role enum, normalized unique email, Argon2id hashes and additive migration.
- Local-only one-time administrator bootstrap with hidden password prompt and serialized transaction; no HTTP account creation or login.
- Add password tests and dedicated authentication test database integration test. Preserve existing database, migration history and npm policy; pin Zod to observed version.
- Pending local install, audit, build, migration and tests. No production deployment.

## 0.4.3 — Authenticated frontend
- Branded login, session restoration, permission-aware routes and confirmed logout.
- Frontend API contract tests; no dependency or schema changes.

## 0.4.4 — Mandatory authenticator MFA (development)
- Add encrypted TOTP enrollment and password-bound, short-lived challenges.
- Revoke existing password-only sessions; require TOTP to issue new sessions.
- Add manual authenticator setup and test coverage. Recovery codes and QR enrollment remain pending.

## 0.5.0 — Frontend foundation
- Responsive workspace navigation, page headers, status and shared UI primitives.
- Planned module labels; no fabricated business data.
- Navigation regression tests; no dependency or database changes.
