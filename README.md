# Bismillah Plastics CRM

A simplified factory ERP for a plastic manufacturer: products, customers and
suppliers, sales invoicing and receipts, purchase bills, production, stock,
expenses, account transfers, ledgers and reporting. It runs as one backend
serving two clients — a React web workspace and a Flutter Android app.

**Version 1.2.0-dev.1 — a development build.** See the
[latest review](docs/review-2026-12-28.md) and the
[remediation register](docs/remediation.md) for what has been verified, the
[draft release notes](docs/release-notes-1.2.0.md), and [Deployment](#deployment) before going live.

## Contents

| Path | What it is |
| --- | --- |
| `apps/api` | NestJS 12 + Prisma 7 + PostgreSQL 18. Owns all business rules. |
| `apps/web` | React 19 + Vite workspace, served same-origin with the API. |
| `apps/mobile` | Flutter Android client. See [its README](apps/mobile/README.md). |
| `openapi-v1.json` | The API v1 contract. Regenerate with `npm run openapi:export`. Differences are in the [API changelog](docs/api-changelog.md). |
| `fixtures` | Cases that the web and phone suites both run. |
| `docs/operations.md` | Release order, backup, restore and monitoring. |

The API is the only thing that writes to the database. Both clients talk to it
over the same HTTP contract, and three test suites assert they stay in step with
`openapi-v1.json` rather than drifting from it.

## Requirements

- Node.js `>=24.11.0 <25` and npm `>=11.12.0 <12`. `.npmrc` sets `engine-strict`,
  so an install fails outright on a different major. The deploy hosts are pinned
  to match: `.node-version` for the API, `engines.node` in `apps/web/package.json`
  for the web build.
- PostgreSQL 18
- Flutter with Dart `^3.13.7`, and Android Studio, for the mobile client

## Getting started

```bash
npm install
cp apps/api/.env.example apps/api/.env   # then fill in DATABASE_URL
npm run auth:mfa:key                     # writes the MFA key into .env
npm run db:deploy                        # apply migrations
npm run auth:bootstrap                   # create the first Super Admin account
```

Then run the two halves in separate terminals:

```bash
npm run dev:api    # http://127.0.0.1:4000
npm run dev:web    # http://127.0.0.1:5173
```

Sign-in requires a password and a TOTP code; MFA is mandatory and cannot be
skipped. `auth:bootstrap` prints the enrolment details once.

## Checks

```bash
npm run check        # typecheck + build + tests for api and web
npm test             # api and web tests, no database needed
npm run test:db:isolated -w @bp/api    # database tests, on throwaway clusters
npm run db:status    # migration state of the database in .env
```

For the mobile client, `flutter analyze` and `flutter test` from
`apps/mobile`.

`test:db:isolated` starts its own PostgreSQL servers on this computer, creates
them from the migrations and deletes them afterwards, so it cannot reach an
existing database. It needs the PostgreSQL programs (set `PG_BIN` if they are not
found) and also runs the real phone client when Flutter is installed. Add a word
to run part of it: `npm run test:db:isolated -w @bp/api -- finance`.

The older route, a fixed local test database, still works:
`npm run auth:test:deploy` then `npm run auth:test:db`.

**`npm run db:deploy`, `db:test`, `dev:api` and `auth:bootstrap` use whatever
database `apps/api/.env` names.** Check it first.

## Conventions worth knowing before changing code

- **Money is exact.** Decimal strings end to end, never floating point. The web
  formats with `formatPkr`; the mobile client mirrors it in `Money`.
- **Business dates are Asia/Karachi** (UTC+5, no DST) and are plain `YYYY-MM-DD`
  strings, not timestamps.
- **Writes are idempotent.** Every money- or stock-moving write carries a
  client-generated `requestId`; replaying one returns the original result
  instead of posting twice.
- **Corrections are paired reversals**, not edits. Cancelling an invoice creates
  a linked reversing invoice; the original is never mutated.
- **Query schemas are strict.** An unknown query parameter is a 400, so both
  clients send parameters from allowlists pinned to the published contract.
- **Migrations are append-only.** Never edit an applied migration.
- **Accounts are administered, not self-served.** The first account is created
  by `npm run auth:bootstrap`; further accounts come from Administration. A
  Super Admin can set a temporary password or clear a lost authenticator for
  someone else, never for themselves — your own credentials change through
  Account security, which requires a current authenticator code. A sole Super
  Admin who is locked out needs [`auth:recover-admin`](docs/recovery.md).

## Deployment

The web app and the API must stay **same-origin in the browser**. The session
cookie is `SameSite=Strict` and the web client sends `credentials: 'same-origin'`,
so hosting the two on different domains would stop the browser sending the
cookie at all — login would appear to succeed and every later request would
return 401. The fix is a platform rewrite, not a weaker cookie:
`apps/web/vercel.json` proxies `/api/*` to the API host, so the browser only
ever talks to one origin and the CSRF defence stays intact.

```
browser ──► your-app.vercel.app ──┬─► static web build (dist/)
                                  └─► /api/* rewritten to the API host
                                            └─► PostgreSQL
phone  ──────────────────────────────► same https origin, bearer token
```

The API is a long-running NestJS server and cannot run as serverless functions:
every money-moving write serialises behind `pg_advisory_xact_lock`. Host it
somewhere that runs `npm start -w @bp/api` as a process.

### API environment

`NODE_ENV=production` requires all of the following and refuses to start
otherwise. Nothing falls back to a development value.

| Variable | Notes |
| --- | --- |
| `DATABASE_URL` | Required. Pooled connection for the running server. |
| `ALLOWED_ORIGINS` | Required. Comma-separated bare `https://` origins, no path, no wildcard. Set this to the web app's own origin. |
| `HOST` | Defaults to `0.0.0.0`, which is what a platform proxy needs. |
| `PORT` | Defaults to `4000`. |
| `DB_STATEMENT_TIMEOUT_MS` | Per-statement cap. Defaults to 2000 locally and 15000 in production, since a managed database across a network can spend much of a 2s budget on the round trip. |
| `DB_CONNECT_TIMEOUT_MS` | Connection cap. Defaults to 2000 locally, 10000 in production. |
| `MFA_ENCRYPTION_KEY` | Required: 64 hex characters, the same key for the life of the database. |
| `TRUST_PROXY_HOPS` | Proxies in front of the API, default 0. See [operations](docs/operations.md#settings-that-matter). |

With a managed Postgres, take the **session pooler** connection string (port
5432): it gives a dedicated connection per client, so prepared statements work
and no `pgbouncer=true` flag or separate `DIRECT_URL` is needed. The transaction
pooler (6543) is for serverless and is the wrong fit for a long-running server.
Percent-encode any reserved characters in the password — an unescaped `@` parses
into a valid-looking but wrong URL, which the configuration now rejects by name
rather than leaving to a confusing connection error.

In production the cookie is renamed and gains `Secure`, and HSTS is enabled.
Development keeps its loopback origins, plain-HTTP cookie and `bp_dev_session`
name unchanged.

### Order

1. Provision the database, then `npm run db:deploy` against the direct URL.
2. Generate the MFA key with `npm run auth:mfa:key`, then create the first
   account. Bootstrap refuses a non-local database unless you opt in, and asks
   you to type the host back to confirm:
   `BOOTSTRAP_ALLOW_REMOTE=1 npm run auth:bootstrap`.
   Set `MFA_ENCRYPTION_KEY` on the host too, and never change it afterwards:
   it decrypts the stored authenticator secrets.
3. Deploy the API with the variables above and confirm that
   `GET /api/v1/health/ready` returns 200. Always deploy the API before the web app.
4. Set the rewrite destination in `apps/web/vercel.json`, deploy the web app,
   and set `ALLOWED_ORIGINS` to the resulting origin.
5. Sign in over HTTPS and confirm the response carries `Secure` on the cookie.
6. Build the mobile release against the same origin — see the
   [mobile README](apps/mobile/README.md#release-builds).

### Not in this release

- No offline support. Both clients require connectivity. An entry whose answer was
  lost is kept until it is finished or discarded.
- No push notifications or server-sent events; the clients poll, so data is
  fresh when a screen loads or is refreshed, not live.
- No server-side PDF, CSV or Excel rendering. Exports are built client-side.
- `erp.read` / `erp.write` is a single coarse permission scope.
- All money- and stock-moving writes serialise behind one advisory lock.
  Correct under concurrency, but it caps write throughput.

## Secrets

Database passwords, the MFA key and Android signing keys never belong in source,
bundles, logs, tests or version control. `.env` and `*.jks` / `*.keystore` /
`key.properties` are ignored; keep them that way, and generate separate values
per environment rather than reusing development ones.
