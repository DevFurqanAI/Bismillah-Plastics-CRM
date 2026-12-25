# Stage A.5.3 — Authorization (v0.4.2 candidate)

Apply over committed v0.4.1 (3c1470f). Stop all servers and watchers. Overlay archive at repository root. No new dependencies, migration, environment file or manual deletion. The root manifest preserves Argon2/Prisma script approvals, Scarf denial and temporary Effect/MySQL2 overrides. Preserve the local lockfile; reconcile with `npm install --package-lock-only`, then `npm ci`.

## Policy

A single global Nest APP_GUARD applies to controller handlers. Public handlers are marked explicitly at method level; class metadata is not inherited. Health and login are public, as is idempotent logout (even for expired or missing cookies). All unsafe controller methods must pass the trusted-origin and custom-header check, including public writes. Protected handlers validate the session and active account against PostgreSQL for each request. Missing or invalid sessions return 401; an authenticated caller lacking explicit route policy or required role/permissions receives 403. Role and permission conditions are ANDed; all required permissions must be granted. Unknown roles or permissions deny access. Use one policy decorator per method. Protected response headers prohibit caching. OpenAPI JSON is intentionally public in loopback-only development; it is registered by Swagger outside Nest controller guards. Unknown routes still return 404; CORS preflight is handled by middleware. Future raw adapter routes need separate protection. No GET handler should mutate state.

| Endpoint | Policy |
| --- | --- |
| GET /api/v1/health | Public |
| POST /api/v1/auth/login | Public + trusted write |
| POST /api/v1/auth/logout | Public + trusted write, idempotent |
| GET /api/v1/auth/me | account.read.self |
| GET /api/v1/access/me | account.read.self |
| GET /api/v1/access/users/summary | SUPER_ADMIN AND users.read |

The last endpoint returns real aggregate counts grouped by role and active status; no account identifiers, emails, hashes or tokens. Super Admin grants account.read.self and users.read; Owner grants account.read.self. No speculative business grants: add explicit permissions when each module is implemented. The frontend will consume permissions for navigation later; it is never the security boundary. No real Owner creation API yet. Tests create disposable Owner/Admin accounts in bp_crm_auth_test only; never add test accounts to bp_crm_dev. Existing roles are refreshed on every request, but future account mutation workflows must lock and revoke sessions transactionally, and sensitive writes must address authorization/transaction races. Raw Swagger JSON includes cookie security on protected operations; documentation is not enforcement.

## Verification

From root: `npm install --package-lock-only`, `npm ci`, `npm install-scripts ls`, `npm ls effect mysql2 argon2`, `npm audit`, `npm audit --omit=dev`, `npm run db:generate`, `npm run db:status`, `npm run auth:test:deploy` (no new migrations), `npm run check`, `npm run db:test`, `npm run auth:test:db`. Expected 16 regular tests + 1 persistence test + 3 authentication database tests = 20. Stop on unexpected failure. Do not reset either database. Existing dev account unchanged. Use previously documented PowerShell session login and test `/api/v1/access/me` and `/api/v1/access/users/summary` with `-WebSession $crmSession`; logged out both must return 401. Do not share cookie or password. Owner authorization is covered by isolated live tests.

## Limits

Source and syntax review only in authoring environment; full type checking, dependency audit and live DB/HTTP execution must run locally. Password-only local HTTP remains development-only. MFA, HTTPS, persistent throttling, security event history, permission assignments for actual business modules, invitations and frontend login remain pending. In-memory limiter and existing session expiry policies are unchanged. No deployment approval.
