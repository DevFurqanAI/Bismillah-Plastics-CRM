# v0.6.0 — Business master data

## Scope and business rules

Three real database-backed modules are available: Products, Customers, Suppliers. The previous foundation shell is retained. Sales, invoices, supplier bills, stock balances, payroll, customer pricing, financial balances and reports are not implemented in this release. No sample business records are inserted.

Products describe finished HDPE/PET products. Each record has a manually assigned unique code, name, material, fixed cans per bundle (1–1,000,000), current piecework wage per bundle in PKR (nonnegative, up to two decimal places), notes and active status. Zero wage is allowed; it does not mean production payroll is implemented. The rate is NOT the selling price. Future production and invoice lines must snapshot the applicable rate and packaging quantity at posting time; editing this catalog must never recalculate historical records. This release has no stock mutation or costing logic.

Customers and suppliers each have a separate code namespace and table; a party acting as both can be entered in both. Fields: code, name, contact person, telephone, email, address, city, notes and active status. Phone is a string (leading zero retained). Contact details are optional. Duplicate names are allowed; codes are unique per module, case normalized to uppercase, 1–40 ASCII letters, digits, hyphens or underscores, starting with a letter or digit. Names need not be unique. No opening balance fields: those belong to future ledger transactions.

No hard-delete API. Deactivate to retire records and reactivate to restore them. Inactive records remain viewable/editable via the status filter. Both current roles (OWNER and SUPER_ADMIN) receive explicit read/write grants for all three modules, while user administration stays Super Admin only. These are provisional private-family-business role decisions; refine if duties change. Future transactions must reject inactive masters for new postings while retaining historical references.

## API

Base `/api/v1`; for each of `products`, `customers`, `suppliers`:

- `GET /{module}?page=1&pageSize=20&search=&status=active&sort=name&direction=asc` — `{data,meta:{page,pageSize,total,totalPages}}`. Sort `name`, `code`, `updatedAt`; direction `asc`, `desc`. Status `active`, `inactive`, `all`. Search code/name plus party contact/phone/city; literal, case-insensitive. Read page and count in a repeatable-read transaction. Stable ID tie-breaker. Max page size 100 and page 100000.
- `GET /{module}/{uuid}` — `{data}`.
- `POST /{module}` — create (201), payload includes only editable fields. The server assigns ID, active status, initial revision and timestamps.
- `PATCH /{module}/{uuid}` — replace editable fields plus the current integer `revision`. A stale update returns 409 `STALE_RECORD`. Update and retrieval share a database transaction. No partial-field PATCH contract.
- `PATCH /{module}/{uuid}/status` — `{revision,isActive}`. Same revision protection, no deletion.

All routes use the existing global access guard and exact origin/custom-header CSRF validation for writes. Strict Zod schemas reject extra fields and incorrect types. PostgreSQL checks constrain codes, names, revisions, product material, bundle quantity and rate; unique indexes prevent duplicate codes, including concurrent creates. API serializes Prisma Decimal as a JSON string. No automatic client retry for uncertain writes; check the record before retrying. SQL migration `20261226000000_business_masters` adds only these tables and indexes. Existing auth records and migration history untouched.

## User interface

Master data links appear only with read permission; add/edit/status actions require write permission. Full-page list, create, detail and edit views. Search and filters in URL; server-side sorting and paging; loading/error/empty states; field and server validation; successful action toast; status confirmation inline. No fake counts or transactions. Forms are in memory; unsaved input can be lost on navigation, refresh, or existing auth session revalidation. No unsaved-change router blocker in this version. No global notification queue, bulk import/export, audit-event history or offline persistence. No business data is stored in browser storage.

## Installation / verification

Stop Vite, API and compiler watchers. Back up the development database before migration. Extract to project root. The combined archive includes the v0.5.0 foundation changes required when starting from v0.4.5; previous v0.5.0 files may be overwritten. If local modifications exist, inspect and preserve them in Git first. Do not delete the lockfile, existing migrations or `.env` files. Do not regenerate the MFA key or bootstrap another user.

Run at root:

```powershell
npm install --package-lock-only
npm ci
npm install-scripts ls
npm ls effect mysql2 argon2
npm audit
npm audit --omit=dev
npm run db:generate
npm run db:deploy
npm run db:status
npm run auth:test:deploy
npm run check
npm run db:test
npm run auth:test:db
```

Stop at the first unexpected failure. Expect six migrations, including the new business masters migration, and 44 tests: 24 backend, 12 frontend, 1 persistence, 7 isolated auth/business integration. The new live master test requires the existing dedicated `bp_crm_auth_test` database, no existing users or master rows; it guards the database name, creates synthetic fixtures and deletes only its own prefixed records/users. Never point `.env.auth-test` at the real CRM database.

Manual acceptance: sign in with MFA, create one real or clearly marked test record in each module, reload to verify persistence, edit, attempt a duplicate code, search, sort, filter by inactive and reactivate, test 2 tabs with stale revisions, refresh and sign out. Test desktop/mobile browser widths. Use deactivation for unwanted test records, or keep actual master data; no delete tool is supplied. Confirm security and administration routes are unchanged. Commit only after verification.

## Remaining gates

This is a local-development candidate, not production-ready. Complete full TypeScript compilation, migration deployment, browser verification and integration tests on the user's configured environment. No independent security audit, business audit event history, backup/restore drill or production HTTPS configuration yet. Master data does not replace transaction accounting or inventory. Final foundation verification is combined into this candidate; it is not claimed complete until local tests pass. No new packages are introduced.
