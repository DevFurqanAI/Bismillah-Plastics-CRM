# Install or update on Windows

Run PowerShell using a local Windows account with access to the repository and to PostgreSQL. Keep the existing application database and the existing `MFA_ENCRYPTION_KEY` in `apps/api/.env` if present. Existing encrypted authenticator secrets depend on that key. Store backups and environment files outside any source archive.

## Back up and checkpoint

From the existing checkout, inspect tracked and untracked changes. Commit the existing source changes you want to keep before applying the archive. Skip the commit if the working tree is clean.

```powershell
Set-Location 'D:\Bismillah-Plastics-CRM'
git status --short
git diff
git switch -c work/v0.8-development
git rev-parse HEAD
```

Back up the configured local database with the actual database name and role. The commands below assume the existing default development database and PostgreSQL install path. `-W` prompts for the password when needed. Copy `apps/api/.env` to a private backup location separately if you already have one.

```powershell
$pgBin = 'C:\Program Files\PostgreSQL\18\bin'
$backupDir = Join-Path $env:LOCALAPPDATA 'BismillahCrmBackups'
New-Item -ItemType Directory -Force -Path $backupDir | Out-Null
$dumpFile = Join-Path $backupDir ("bp-crm-before-v08-{0}.dump" -f (Get-Date -Format 'yyyyMMdd-HHmmss'))
& "$pgBin\pg_dump.exe" -h 127.0.0.1 -p 5432 -U bp_crm_dev -W -Fc -f $dumpFile bp_crm_dev
if ($LASTEXITCODE -ne 0) { throw 'Database backup failed' }
& "$pgBin\pg_restore.exe" --list $dumpFile | Select-Object -First 8
if ($LASTEXITCODE -ne 0) { throw 'Could not read the database backup' }
```

## Apply the source

Extract the complete ZIP to a staging folder. Overlay the new source onto the checkout while keeping Git metadata and private environment files. The ZIP has a single top-level directory. The command also works with a new empty project folder. Stop the running API and frontend before applying the update.

```powershell
$archive = Join-Path $env:USERPROFILE 'Downloads\Bismillah-Plastics-CRM-v0.8.0-development.zip'
$stage = Join-Path $env:TEMP ("Bismillah-v08-{0}" -f (Get-Date -Format 'yyyyMMdd-HHmmss'))
Expand-Archive -LiteralPath $archive -DestinationPath $stage
$source = Join-Path $stage 'Bismillah-Plastics-CRM-Share'
robocopy $source 'D:\Bismillah-Plastics-CRM' /E /XD .git node_modules dist /XF .env .env.auth-test
if ($LASTEXITCODE -ge 8) { throw 'Source copy failed' }
Set-Location 'D:\Bismillah-Plastics-CRM'
git status --short
node --version
npm --version
npm ci
npm run db:generate
```

For a new installation, create a local PostgreSQL database named `bp_crm_dev` owned by a dedicated login role, then copy `apps/api/.env.example` to `apps/api/.env` and fill in the URL using the actual role and URL-encoded password. Run `npm run auth:mfa:key` once if the file has no MFA key. Bootstrap the initial Super Admin with `npm run auth:bootstrap` only if the database contains no accounts. This command prompts privately for credentials.

Deploy and verify the schema. The original seven migrations stay in place and three migrations follow them. No database reset is needed.

```powershell
npm run db:deploy
npm run db:status
```

If your database unexpectedly contains old bundle stock, the upgrade checks legacy inventory against its movement history before converting it. A failed reconciliation aborts the conversion. Resolve a mismatch on a backup copy using original stock and movement records before retrying. See [posting and costing rules](operations-v0.8.md) for how legacy prices and receipts are treated.

Open two PowerShell terminals at the project root.

```powershell
npm run dev:api
```

```powershell
npm run dev:web
```

Open `http://127.0.0.1:5173`. The default local API is `http://127.0.0.1:4000/api/v1`. Sign in and complete authenticator enrollment when prompted.

## Verify locally

Run the workspace tests and build. Run the database foundation probe only against an isolated local test installation called `bp_crm_dev`. It writes a probe record and removes it. Point a separate checkout or the development configuration of an isolated installation to that database for this command.

```powershell
npm run check
npm audit
npm run db:test
```

For the end-to-end database suite, provision a dedicated, empty local database named `bp_crm_auth_test` and put its connection URL in the ignored file `apps/api/.env.auth-test`. Use a dedicated test role with ownership of the test database and its schema. The suite checks that its URL targets that database and removes its fixtures after execution.

```powershell
npm run auth:test:deploy
npm run auth:test:db
npm run db:status
```

Follow the [manual acceptance checklist](acceptance-v0.8.md).

## Git checkpoint

After inspecting the source and verifying it locally, commit an evaluation checkpoint. The final `v0.8.0` release tag belongs to a later verified release.

```powershell
git diff --check
git add -A
git diff --cached --name-only
git diff --cached --stat
git commit -m "Implement v0.8 ERP development build"
git tag -a v0.8.0-dev.1 -m "Local v0.8 development checkpoint"
```

Inspect the staged file list before committing. Keep credentials, recovery exports and database dumps outside Git.
