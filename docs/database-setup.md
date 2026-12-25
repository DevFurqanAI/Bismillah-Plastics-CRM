# Stage A.3 — Windows PostgreSQL setup
Use the existing running PostgreSQL 18 Windows service. No Docker required. In PowerShell from the repository root:

```powershell
$psql = 'C:\Program Files\PostgreSQL\18\bin\psql.exe'
Test-Path $psql
& $psql --version
& $psql -h 127.0.0.1 -p 5432 -U postgres -d postgres -W
```

If the executable is elsewhere, find it from `Get-CimInstance Win32_Service -Filter "Name='postgresql-x64-18'" | Select-Object PathName` or use DBeaver. Enter your existing PostgreSQL administrator password locally. If authentication fails, stop and diagnose; don't edit pg_hba.conf to trust or reset existing databases.

Inside psql first check `\du bp_crm_dev` and `\l bp_crm_dev`. If neither exists, execute:

```sql
CREATE ROLE bp_crm_dev LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE;
```

Then `\password bp_crm_dev` (interactive, choose a unique strong password, no secret in SQL history). Then:

```sql
CREATE DATABASE bp_crm_dev OWNER bp_crm_dev;
```

Run CREATE DATABASE outside any transaction. If either name already exists, stop and inspect rather than overwriting or dropping it. This dev role owns only its own new database; production will separate runtime and migration privileges. Exit with `\q`.

Test login using `& $psql -h 127.0.0.1 -p 5432 -U bp_crm_dev -d bp_crm_dev -W -c "SELECT current_database(), current_user, version();"`.

Copy example only if no .env exists:

```powershell
if (-not (Test-Path apps/api/.env)) { Copy-Item apps/api/.env.example apps/api/.env }
code apps/api/.env
```

Replace password placeholder with your URL-encoded password, not the admin password. Use an unreserved strong random password (letters, digits, hyphen, underscore) if you want to avoid URL escaping. If using other characters, percent-encode them locally; never paste passwords into chat or command history. Check for an existing DATABASE_URL environment variable without printing it: `Test-Path Env:DATABASE_URL`. If true and not intended for this project, `Remove-Item Env:DATABASE_URL` in that terminal (only affects current process environment). Existing process variables take precedence over .env. Open new terminals carefully.

```powershell
npm install
npm run db:generate
npm run db:deploy
npm run db:status
npm run check
npm run db:test
npm audit
```

Stop on the first failure. No reset, db push or destructive migration is needed. The live test only writes a temporary UUID row to the development probe table and cleans it up; it checks a committed decimal value from a separate client and the actual HTTP health response. If interrupted, the harmless probe may remain. No real financial data should be present. Health ready indicates migrated table readable, not proof of all future business transactions. The API remains reachable with a degraded status when a configured database cannot be queried. Missing environment reports not-configured; invalid nonempty URL fails configuration rather than silently falling back. Do not deploy publicly.
