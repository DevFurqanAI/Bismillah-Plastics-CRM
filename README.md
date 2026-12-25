# Bismillah Plastics CRM — Stage A.4 (0.3.0 candidate)
Apply over verified and committed v0.2.0. See docs/backend-infrastructure.md. Stop both servers; extract directly into the project root. No deletions, new migrations or database resets. Keep your local `.env`, lockfile and Git history.

From repository root, using Node 24 and npm 11.21.3 or newer within 11.x:
1. `npm install` (reconcile the new manifests and existing lockfile).
2. `npm ls effect mysql2` and `npm ls --all` (check dependency tree).
3. `npm audit` and `npm audit --omit=dev`; `npm install-scripts ls` (review scripts; do not globally approve).
4. `npm ci` (verify reproducibility); `npm run db:generate`; `npm run db:status`.
5. `npm run check`; `npm run db:test`.
6. `npm run dev:api` and `npm run dev:web` in separate terminals. Verify health and OpenAPI JSON at http://127.0.0.1:4000/api/v1/docs-json.
7. Send outputs and updated lockfile before committing. Never send .env or credentials.

Local database setup: docs/database-setup.md. This patch does not alter existing migrations or introduce business data. No production use yet. Authoring environment cannot resolve npm registry, run Node 24 or access your PostgreSQL service; source and archive checks only, not a claim of successful local build.
