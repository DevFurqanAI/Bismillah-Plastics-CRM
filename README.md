# Bismillah Plastics CRM — Stage A.2 (0.1.0)
Fresh local-development foundation. No old prototype code, database, authentication or business records. Do not use in production.

## Windows 11 / PowerShell
1. Create a new empty project folder (not the old AI Studio project). Extract this ZIP directly into it so package.json is at the root. Open that folder in VS Code.
2. Verify Node 24 LTS (>=24.11, latest 24.x patch recommended) and npm 11: `node -v`, `npm -v`, `git --version`. If needed, update Node from nodejs.org first.
3. From the root run `npm install` once (creates the single root package-lock.json). Do not force-install on errors.
4. Run `npm run check` and `npm audit`. Send complete error output if anything fails. The archive has no lockfile because the authoring environment cannot reach npm; installation/build/test/audit not independently verified there.
5. Terminal 1: `npm run dev:api`. Terminal 2: `npm run dev:web`. API uses 127.0.0.1:4000; Vite uses 127.0.0.1:5173. No database or Docker needed. API dev script compiles once; restart after TypeScript edits. Web supports HMR.
6. Open http://127.0.0.1:5173. Foundation screen should report Web Running and API Reachable. In another terminal `Invoke-RestMethod http://127.0.0.1:4000/api/v1/health`. Expected status ok, service bismillah-api, database not-configured. Stop API with Ctrl+C, click Check API again, confirm Not reachable; restart and retry.
7. After checking, `git init`, `git add .`, `git status`, `git commit -m "Initialize Bismillah Plastics CRM foundation"`. Review staged files before commit. Keep package-lock.json; use npm ci for repeat installs.

## Scope
React + Vite + Tailwind, direct routing, actual official emblem, color tokens, a Nest API health endpoint, same-origin proxy, HTTP smoke test, architecture/update documentation. No demo transactions, no auth, no database or offline claims. Later stages introduce actual database and business logic. Keep existing PostgreSQL service/database untouched until A.3.

## Review
Read docs/dependencies.md and docs/update-protocol.md. Source is reviewed statically; the actual install, peer resolution, compilation, runtime and browser checks must be run locally. Send the root package-lock.json and npm run check / npm audit outputs before the next phase. Do not send credentials.
