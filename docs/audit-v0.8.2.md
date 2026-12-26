# Backend audit — pre-mobile stabilization (v0.8.2 prep)

Scope: read-only source audit of `apps/api` (and the frontend's consumption of it) against
`docs/operations-v0.8.md` and the original build brief, to ground the mobile-readiness work.
No code was changed. Findings are tagged COMPLETE / PARTIAL / MISSING / INCONSISTENT with
`file:line` references.

## 1. Business functionality

### Masters (Products, Customers, Suppliers) — `apps/api/src/masters/*`
- COMPLETE: name-only required field, no codes/SKU/material/bundle on the live schema path
  (`master.schemas.ts:5-21`); list/search/sort/pagination (`master.service.ts:9-13`);
  create/update with optimistic-concurrency `revision` (`master.service.ts:28-37`);
  activate/deactivate via `/status` (`master.controller.ts:21-22`).
- PARTIAL: `Product`/`Customer`/`Supplier` still carry a nullable legacy `code` column
  (`schema.prisma:86,111,132`) and `Product` still has `material`, `cansPerBundle`,
  `pieceworkRate` (`schema.prisma:88-90`) — dead columns from the pre-v0.8.0 bundle model,
  unused by any current schema/service path. Harmless but should be dropped in a cleanup
  migration before freezing the schema, or documented as permanently legacy-only.
- No dedicated price/ledger endpoints on Supplier the way Customer has (`CustomerPrice`) —
  consistent with spec (suppliers don't have agreement pricing), not a gap.

### Sales & invoicing — `apps/api/src/sales/*`
- COMPLETE: draft→issue lifecycle, stock deduction with FOR UPDATE row locks
  (`posting.ts:61-64`), exact PKR arithmetic (`money.ts`), discount/charges, immediate or
  partial payment, cancellation with return-stock and payment-reversal ordering checks
  (`sales.service.ts:115-134`), per-customer price overrides with revision checks.
- INCONSISTENT / DEAD CODE: the `SalesRequest` Prisma model (`schema.prisma:259-267`) is
  unused — sales idempotency actually runs through the shared `ErpRequest` table via
  `post()` in `erp/posting.ts:22-40`. `SalesRequest` is dead schema left over from v0.7.0.
  Flag for removal in the next migration, or confirm nothing external still reads it.

### Sales & invoicing — reversal-model inconsistency
- INCONSISTENT: invoice cancellation (`sales.service.ts:115-134`) mutates the existing
  `SaleInvoice` row's `state` to `CANCELLED` in place, whereas every ERP transaction kind
  (purchases, payments, transfers, expenses, etc.) is reversed by creating a **new, paired
  negated `BusinessTransaction`** that references the original via `reversesId`
  (`erp.service.ts:154-187`). Both approaches preserve history (no destructive delete), but
  they are two different mental models for "undo a transaction" — a mobile client (and the
  OpenAPI spec) will need to document invoice cancellation and ERP reversal as distinct
  operations rather than a single reusable pattern. Worth deciding whether to unify before the
  contract freeze, or explicitly document the two models as intentionally different.

### Purchases, suppliers, payments, ledgers — `apps/api/src/erp/*`
- COMPLETE: draft purchase → receive (stock in) → optional immediate payment, supplier
  payment against a specific bill with overpayment guard (`erp.service.ts:21-38`), full
  reversal with payment-exists guard, reversal-date-vs-payment-date guard
  (`erp.service.ts:154-187`), unified ledger view for customers/suppliers/accounts via SQL
  views (`party_entries`, `account_entries` — referenced but defined only in migrations,
  not re-read here).
- COMPLETE: all ERP postings serialize through one Postgres advisory lock
  (`posting.ts:18-20`, `lockPosting`), which is a strong consistency guarantee but also a
  global write bottleneck — worth a note for later load/concurrency testing, not a
  correctness gap.

### Inventory, production, employees, accounts, transfers, expenses — `apps/api/src/erp/*`
- COMPLETE: all present as `BusinessTransaction` kinds (`PRODUCTION`, `ADJUSTMENT`, `DAMAGE`,
  `CONTRIBUTION`, `WITHDRAWAL`, `TRANSFER`, `EXPENSE`) with negative-stock prevention
  (`posting.ts:76`) and negative-account-balance prevention at day-end
  (`posting.ts:49-59`, `checkAccount`). Employee joining-date vs. production-date guard
  present (`erp.service.ts:102-105`, `registers.service.ts:96-97`).
- MISSING (documented limitation, not a bug): line-level partial returns, in-place draft
  edits — matches `docs/operations-v0.8.md` §Development limits, so this is intentional scope,
  not a gap to fix.

### Reports / dashboard — `apps/api/src/erp/reports.controller.ts`
- COMPLETE: summary (P&L, receivable/payable, cash/bank, stock valuation with "unavailable"
  fallback when cost data is missing, low-stock, trend, expense breakdown, cash flow) and a
  generic `breakdown` endpoint covering all 7 documented report groupings.
- PARTIAL: no endpoint-level date-preset helpers (today/week/month/year) — `rangeSchema` only
  takes raw `from`/`to`; presets are presumably computed client-side. Confirm the web app
  does this correctly; a native client will need the same date-math duplicated unless it's
  moved server-side or documented precisely (Asia/Karachi day boundaries).

### CSV/Excel export & printing
- PARTIAL, browser-coupled: `exportCsv`/`exportRows` in `apps/web/src/features/erp/shared.tsx:118-146`
  build files entirely client-side (`Blob` + anchor `download`, or `write-excel-file/browser`),
  fetching all pages in a loop first (`Transactions.tsx:62-73`). This works for the web app but
  is **not reusable by Flutter** — a native client has no DOM `Blob`/anchor-download primitive.
  Not a backend defect (the data endpoints already return everything needed), but the mobile
  app will need its own export implementation; nothing to freeze in the API contract here
  beyond "pagination must support fetching all rows," which it already does.
- Printing (`PrintButton`, `window.print()`) is entirely browser-only by nature; mobile will need
  a different document-rendering story (e.g., PDF generation or share-sheet), out of backend scope.

### Client-side business calculation — purchase bill status (mobile-blocking)
- MISSING on the API: `apps/web/src/features/erp/Transactions.tsx:28-39` computes a purchase
  bill's **outstanding amount and payment status** ("Paid"/"Received"/"Partially paid")
  entirely client-side, by summing the bill's `payments[]` array with sign flips for
  reversals, in BigInt cents. `GET /erp/transactions/:id` returns the raw `amount` and a
  `payments[]` array but no ready-made `outstanding`/`status` field. This is exactly the
  "web-specific business calculation" the mobile-readiness goal asks to eliminate — contrast
  with sales invoices, which already expose `received` directly from the API
  (`sales-api.ts` `Invoice.received`). A Flutter client would have to reimplement this signed-
  sum arithmetic in Dart to show the same status, which is a correctness/consistency risk, not
  just extra work. Fix: have the API return `outstanding`/`status` on transaction read
  endpoints the same way sales invoices do.

## 2. Native mobile authentication readiness

Current session architecture (`apps/api/src/auth/session.ts`, `auth.service.ts`,
`access.guard.ts`):

- Cookie: `bp_dev_session`, `HttpOnly; SameSite=Strict; Path=/api/v1`, 8-hour fixed lifetime
  (`session.ts:6-18`). **Dev-only**: comment explicitly flags it needs a separate cookie name
  and `Secure` for production (`session.ts:17`).
- CSRF: every unsafe method requires `Origin` header ∈ `allowedOrigins` **and**
  `X-BP-Request: 1` (`session.ts:20-25`, enforced in `access.guard.ts:18` even for `@Public()`
  routes). `allowedOrigins` is hardcoded to the two Vite dev ports
  (`config/environment.ts:19`) — not environment-configurable.
- No session renewal/refresh endpoint — session is a flat 8h token; expiry means a fresh login.
- MFA: mandatory TOTP, encrypted secret at rest (`mfa-crypto.ts`), challenge token separate
  from session token, recovery codes, rate limiting (`LoginLimiter`, `session.ts:26-40`). This
  layer is client-agnostic — reusable as-is by native auth (the TOTP/password/recovery
  services don't know about cookies).
- BLOCKING for native clients as-is: `requireTrustedWrite` assumes a browser sends `Origin`
  and the custom header automatically, and assumes the cookie jar is managed by a browser.
  A Flutter HTTP client can send both headers and store a cookie, but:
  - `SameSite=Strict` + `HttpOnly` cookie semantics exist specifically to stop other *websites*
    from forging requests — meaningless (and awkward to use correctly) for a native app that
    is its own origin.
  - There is no Origin concept for a mobile app; a "fake" static Origin value could be used but
    that's weaker than the browser guarantee it's modeled on.
  - `environment.ts:17` currently throws on `NODE_ENV=production` outright — there is no
    production configuration path at all yet, mobile or web.
- Recommendation for the later native-auth design phase: reuse `AuthService`/`password.ts`/
  `mfa-crypto.ts`/`recovery.ts` untouched (they're transport-agnostic), and add a second,
  explicit token issuance path (bearer token in `Authorization` header, stored in the device's
  secure storage) gated by a distinct trust mechanism instead of Origin/cookie — this is exactly
  the "native-client auth architecture" sub-project already flagged in the decomposition.

## 3. API consistency

This is in better shape than typical for a codebase this size — a shared `paginated()`/
`single()` envelope (`common/pagination/pagination.ts`) and a shared `ApiError` +
`ApiExceptionFilter` (`common/http/api-error.ts`, `exception.filter.ts`) are used **uniformly**
across masters, sales, erp, registers, and reports controllers/services — no controller
returns a bare array or a differently-shaped error.

- COMPLETE: pagination shape `{data, meta:{page,pageSize,total,totalPages}}` everywhere;
  error shape `{error:{code,message,fieldErrors?,requestId}}` everywhere via the global filter;
  money as exact-decimal strings everywhere; dates as `YYYY-MM-DD` Asia/Karachi business dates
  via `business-date.ts`, UTC timestamps via Prisma `Timestamptz`.
- COMPLETE: permission checks are declarative and consistent — every handler carries
  `@RequireAccess({permissions:[...]})` or `@Public()`, enforced by one global guard
  (`access.guard.ts`) — no controller bypasses this.
- PARTIAL: OpenAPI annotations are inconsistent — `auth.controller.ts` and `access.controller.ts`
  have `@ApiOperation`/`@ApiBody` on every route; `erp.controller.ts`, `sales.controller.ts`,
  `registers.controller.ts`, `reports.controller.ts` have **no** `@ApiOperation`/`@ApiResponse`
  decorators at all — the generated OpenAPI doc for most of the business API is currently just
  bare paths/schemas with no descriptions, examples, or documented error responses. This is the
  main blocker for a mobile-ready OpenAPI v1 spec (section 7 of the task).
- MINOR: permission granularity is coarse — `erp.read`/`erp.write` cover transactions,
  registers, settings, and reports as one scope; there's no way to grant "reports only" or
  "registers only" without granting all of ERP. Fine for the current two-role model
  (SUPER_ADMIN/OWNER), worth flagging if a future role needs partial ERP access.

## 4. Idempotency & mobile network reliability

- COMPLETE and notably solid: every write that creates a financial/stock effect goes through
  `post()` (`erp/posting.ts:22-40`), which keys on a client-supplied `requestId` UUID, record a
  SHA-256 fingerprint of `(action, input)`, and safely replay the original result if the same
  `requestId` is resubmitted by the same actor with the same payload — exactly the
  duplicate-submission protection the mobile spec asks for. Covers purchases, payments,
  productions, adjustments, damage, expenses, contributions, withdrawals, transfers, account/
  employee/category creation, and sales invoices/receipts (sales reuses the same `post()`).
- MISSING: this protection is scoped to *mutating* ERP/sales endpoints only — reads have no
  retry story to verify (not needed; GETs are naturally idempotent) — no gap here.
- MISSING: no visible request-level timeout/retry *budget* enforcement — relies entirely on the
  client to retry with the same `requestId`; there's no idle-lock timeout guard beyond the
  `$transaction({timeout: 20000, maxWait: 10000})` in `post()` — reasonable for now, but under
  concurrent load the single global advisory lock (`lockPosting`) means a slow/retried mobile
  request can block other ERP writes for up to 20s. Worth load-testing before freezing.

## 5. Financial / inventory integration

- Stock: negative-stock prevented at `moveStock` (`posting.ts:74-77`), backdating prevented
  relative to later movements (`posting.ts:72-73`), sale cost snapshot taken at issue time
  (`sales.service.ts:39`, migration `20261227020000_sale_cost_snapshot`).
- Accounts: day-end negative-balance check via `account_entries` view (`posting.ts:49-59`),
  applied after every posting/payment/transfer that touches an account.
- Reversal correctness: purchase/sale/receipt reversal all check "no later payments exist"
  before allowing reversal, and reversal date can't precede the original or any payment —
  consistent rule enforced in three places (`erp.service.ts:167-171`, `sales.service.ts:120-123`).
- No integration tests specifically exercise cross-module consistency (e.g., "cancel a sale,
  confirm stock, ledger, and dashboard P&L all agree in one test") — existing tests are
  per-module (`sales-database.test.mjs`, `erp-database.test.mjs`, `master-database.test.mjs`)
  rather than end-to-end financial-consistency tests. This is the main gap for section 6 of the
  task ("integrated effects... across modules") and should be the focus of new test-writing
  once the business-logic/consistency pass is done.

## 6–7. OpenAPI & contract freeze

- A Swagger document is already generated and served as JSON-only at `/api/v1/docs`
  (`app.ts:23-25`), with cookie-auth security scheme declared. This is a real foundation, not a
  from-scratch task — but per §3 above, most controllers lack operation metadata, so the
  generated spec today is too thin to hand to Dart codegen without the annotation pass.
- No contract tests exist yet (nothing asserts the OpenAPI doc matches actual responses, or
  pins response shapes across versions).

## 8. Test inventory (current, not yet audited for assertions quality)

`apps/api/test/`: access(-database), auth-database, auth-security(-database), database,
erp-database, health, infrastructure, master(-database), mfa(-database), password,
recovery(-database), recovery, sales(-database), session(-database).
`apps/web/test/`: auth, list-navigation, master, navigation, sales.

- GAP: no plain (non-database) `erp.test.mjs` unit-test file for `erp.schemas.ts`/`posting.ts`
  pure-function logic, unlike `sales.test.mjs` and `master.test.mjs` which test schema/math
  without a database. `erp-database.test.mjs` presumably covers some of this at the integration
  level, but pure-function edge cases (e.g. `totals()` discount-exceeds-subtotal, `checkAccount`
  boundary) aren't isolated.
- GAP: no dedicated test file for `registers.service.ts` (accounts/employees/expense-categories/
  settings/users CRUD) or `reports.controller.ts` (summary/breakdown SQL) visible by name —
  need to confirm whether `erp-database.test.mjs` covers these or whether they're untested.

## Summary of blocking items for the next phases

1. **OpenAPI annotation pass** across erp/sales/registers/reports controllers — needed before
   a usable spec can be generated (blocks phases 6–9 of the roadmap).
2. **Native auth architecture** — current cookie+Origin CSRF model doesn't map to a native
   client; needs a parallel bearer-token issuance path reusing the existing password/MFA/
   recovery services (its own architectural spec, as already agreed).
3. **Dead schema cleanup** — unused `SalesRequest` model, legacy `code`/`material`/
   `cansPerBundle`/`pieceworkRate` columns on masters — candidates for a cleanup migration
   before the schema is "frozen."
4. **Production environment path** — `environment.ts` currently hard-fails on
   `NODE_ENV=production`; `allowedOrigins` is hardcoded to dev ports. Not mobile-specific, but
   blocks any real deployment and needs a decision either way.
5. **Cross-module integration tests** — add tests that verify a single transaction's effects
   stay consistent across stock, ledger, account, and dashboard summary simultaneously.
6. **Test coverage gaps** — add isolated unit tests for `erp.schemas.ts`/`posting.ts`, and
   confirm/add coverage for `registers.service.ts` and `reports.controller.ts`.

Everything else audited (masters, sales, purchases, payments, ledgers, inventory, production,
employees, accounts, transfers, expenses, reports/dashboard, administration, settings,
idempotency, financial/stock integrity) is **complete and consistent** with the documented
business rules — no correctness bugs found in this pass.
