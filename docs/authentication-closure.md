# Stage A.5.8 — Focused authentication closure (v0.4.5 candidate)

Baseline: verified v0.4.5-recovery.1, user commit 9df842d. Google Sign-In is deferred until the final development stages; trusted-device enrollment is deferred until Windows/offline work. No new login methods or database schema changes in this release.

## Review findings and changes

- MFA challenge cancellation previously deleted a challenge without acquiring the account row lock used by login, verification and recovery. A cancellation racing a verification could cause an inconsistent error even though the transaction would fail closed. Cancellation now locks the same account row and deletes only the matching token hash. Cancelling an obsolete challenge cannot remove its replacement. If verification wins the race, cancellation does not revoke the already-created authenticated session; sign out explicitly.
- An unconfirmed logout previously shared the generic session-unavailable UI, exposing a retry-verification action that could restore the session despite the user's sign-out intent. It now has a dedicated screen offering only retry sign-out. This is an in-memory UI safeguard, not proof that the server revoked the session. Reloading the page can restore an unrevoked cookie; do not leave a shared device until the server confirms logout.
- New actual HTTP regression checks cover exact-origin and custom-header protection across all six authentication write endpoints, malformed input rejection, non-reflection of a synthetic secret, no-store response headers, protected recovery endpoints and idempotent logout. New isolated PostgreSQL regression checks cover cancellation, stale challenges and concurrent cancellation/verification. Frontend utilities now also test the no-store fetch setting, role consistency and permission lookup failures during session restoration.
- Existing MFA, recovery-code rotation, Argon2id, session duration and authorization behavior are preserved. No changes to existing secrets, enrolled authenticators, recovery-code batches or sessions are intended by installation alone.

## Install and verify locally

Stop all frontend/backend/compiler processes. Extract the incremental ZIP directly into the repository root, replacing matching files. Keep `.env`, `.env.auth-test`, all migrations, the current lockfile, the database and secure backups. Do not regenerate the MFA key or bootstrap another account.

Run from the root, stopping at the first unexpected error:

```powershell
npm install --package-lock-only
npm ci
npm install-scripts ls
npm ls effect mysql2 argon2
npm audit
npm audit --omit=dev
npm run db:generate
npm run db:status
npm run auth:test:deploy
npm run check
npm run db:test
npm run auth:test:db
```

Expected: five migrations already applied; 20 backend tests, 5 frontend tests, 1 live database test and 6 live auth tests (32 total). The added live test checks the dedicated local `bp_crm_auth_test` database is empty before creating its temporary account and cleans up only that account. No change to the real administrator is needed. No new dependency approval is intended. Review the final output before committing.

## Manual acceptance

1. Start both servers; sign in using the existing password and authenticator. Existing enrollment and recovery-code count must remain unchanged. Do not consume a real recovery code for this release.
2. At the MFA prompt, click Start again; the sign-in page should return. Repeat login and complete MFA using a fresh code. Refresh the workspace to restore the session.
3. While authenticated, stop only the backend and click Sign out. The dedicated Sign-out not confirmed screen should appear (allow the request timeout). It must offer Retry sign-out, not Retry verification. Restart the backend, then retry sign-out. Confirm the login page returns and direct navigation to `/administration` redirects to login. If the browser is reloaded before logout is confirmed, the session may still be valid.
4. Sign in again and inspect Account security. Confirm the recovery-code count is as expected. Do not share secrets, actual recovery codes, live OTPs or cookies.

## Deferred and production gates

Feature-complete for local development only, after the above checks pass. Not an independent security audit. Production remains blocked by configuration. Before deployment: HTTPS and secure cookies, robust rate limiting (current fixed-window process-local password limits and per-challenge database limits are not distributed/account-wide), security event logging, secure account provisioning/deactivation and revocation on credential changes, expired-session/challenge retention/cleanup, key backup/rotation strategy, disaster recovery and restore testing, browser end-to-end and independent security review. First enrollment still trusts the existing password. Loss of all authenticator backups and recovery codes has no implemented self-service recovery. Browser visibility-based revalidation may discard the one-time recovery-code display; save immediately. Offline authorization must be designed separately. Review future business endpoints for explicit access and object-level checks.

The local user is responsible for live validation; authoring environment cannot execute full NestJS/Prisma/PostgreSQL tests. Do not label this release verified until local acceptance is complete.
