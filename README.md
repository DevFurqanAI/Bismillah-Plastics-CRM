# Bismillah Plastics CRM — Stage A.3 (0.2.0)
Local-only development, no business records or authentication. Apply this update over verified v0.1.0. See docs/database-setup.md for exact Windows steps. No files need deletion. Do not overwrite local secrets or Git history.

## Run
1. Stop both servers. Verify clean Git working tree and v0.1.0 checkpoint. Extract update into project root.
2. Create dedicated PostgreSQL role/database `bp_crm_dev` using the database setup guide. Do not reuse old CRM databases.
3. Copy apps/api/.env.example to apps/api/.env if absent; edit the connection URL with your own URL-encoded password. Never share the real .env.
4. From root: `npm install`, `npm run db:generate`, `npm run db:deploy`, `npm run db:status`, `npm run check`, `npm run db:test`, `npm audit`.
5. In separate terminals: `npm run dev:api`, `npm run dev:web`. API 127.0.0.1:4000; web 127.0.0.1:5173. API dev compiles once; restart after edits. Web supports HMR.
6. Open http://127.0.0.1:5173. PostgreSQL should read Ready. `Invoke-RestMethod http://127.0.0.1:4000/api/v1/health` should show status ok, service bismillah-api, database ready. Health HTTP 200 means API reachable; database unavailable produces status degraded. No production readiness implied.
7. Check `git status`, `git diff`, and `git check-ignore apps/api/.env apps/api/src/generated/prisma/client.ts`. After all verification succeeds, commit including root package-lock.json, tag v0.2.0. Never commit generated client or secrets.

## Review boundary
Authoring environment cannot resolve npm registry and does not have the verified Node 24 environment or access to your PostgreSQL service. Installation, client generation, compilation, live migrations and tests are pending local verification. The smoke test intentionally does not require a database; the explicit db:test does require a live migrated development database and checks committed decimal persistence across clients. Send outputs and updated lockfile, not secrets. See docs/dependencies.md and docs/update-protocol.md.
