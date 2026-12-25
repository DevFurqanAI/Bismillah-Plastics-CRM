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
