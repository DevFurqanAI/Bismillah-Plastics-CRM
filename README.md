# Bismillah Plastics CRM — v0.7.0 sales and finished stock candidate

Adds customer-specific pricing, stock opening and history, multi-product sales invoices, initial and later invoice-linked receipts, running customer ledgers, and printable invoice views. See [sales and finished stock](docs/sales-and-stock.md) for setup, business rules, testing and limitations. Apply over verified v0.6.0. Seven migration checkpoints, no new dependencies. Local development only; no production accounting or reversals yet.

# Bismillah Plastics CRM — v0.6.0 business master data candidate

First functional business release: products, customers and suppliers, reusable tables/forms and integrated foundation regression tests. Apply over v0.5.0 (or the combined update from verified v0.4.5). See [business master data](docs/business-masters.md) for field rules, migration, permissions, installation and acceptance. No new npm dependencies. Six additive migration checkpoints in total. Keep all existing credentials, MFA keys and recovery backups. Local development only.

# Bismillah Plastics CRM — Stage A.5.8 (v0.4.5 candidate)

Apply over verified v0.4.5-recovery.1. See [authentication closure](docs/authentication-closure.md) for targeted changes, verification and deferred security requirements. No new dependencies or migrations. Preserve all existing environment files, enrollment, recovery backups and lockfile. Local development only.

# Bismillah Plastics CRM — Stage A.5.3 (0.4.2 candidate)

Apply over verified v0.4.1. See [authorization](docs/authorization.md) for installation, policy and verification. No new dependencies or migrations; keep existing .env files and lockfile. Local development only; browser login is next.

# Bismillah Plastics CRM — Stage A.5.1 (0.4.0 candidate)
Apply over verified and committed v0.3.0. See docs/authentication-foundation.md for complete installation, separate auth test DB, verification and initial administrator instructions. Stop all servers/compiler watchers before installing. Extract directly into project root; no manual deletions. Preserve .env, Git history, existing data and package-lock.json. New migration is additive.

Use Node 24 and npm 11.21.3+ within 11.x. `npm install`; review `npm install-scripts ls`; `npm audit`; `npm audit --omit=dev`; `npm ci`; `npm run db:generate`; `npm run db:deploy`; `npm run db:status`; `npm run check`; `npm run db:test`. Stop on failures. Follow dedicated test database setup in docs/authentication-foundation.md, then `npm run auth:test:deploy`, `npm run auth:test:db`, then `npm run auth:bootstrap`. Never send credentials. No login or production deployment yet. Previous setup details: docs/database-setup.md and docs/backend-infrastructure.md.

## v0.4.1
See [session authentication](docs/session-authentication.md) for migration and verification instructions. Browser login UI and production deployment are not enabled.

### v0.4.3 browser authentication
Open http://127.0.0.1:5173 with both servers running. Use the existing administrator credentials. See docs/frontend-authentication.md.

## Mandatory MFA (v0.4.4)
See [MFA setup and verification](docs/mfa.md) before applying the session-revoking migration.

Account recovery candidate: see [recovery documentation](docs/recovery.md).

## A.6 frontend foundation (v0.5.0)
Responsive workspace, shared UI primitives and role-aware navigation. See [frontend foundation](docs/frontend-foundation.md). Business modules are not yet implemented.
