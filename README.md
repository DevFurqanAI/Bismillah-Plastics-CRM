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
