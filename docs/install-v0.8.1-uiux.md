# Install and verify the 0.8.1 UI update on Windows

The incremental archive targets the supplied Bismillah Plastics CRM 0.8.0 development source. The complete archive can be used for a clean source checkout. Use the project’s existing Node.js 24, npm and PostgreSQL setup. Keep `apps/api/.env`, `apps/api/.env.auth-test` and the MFA encryption key in their current private locations.

## Apply the incremental archive

Review and commit your current changes before overlaying updated files. The commands below assume the project is at `D:\Bismillah-Plastics-CRM` and the ZIP is in Downloads.

```powershell
$project = 'D:\Bismillah-Plastics-CRM'
Set-Location $project
git status --short
git switch -c work/v0.8.1-uiux
$zip = Join-Path $env:USERPROFILE 'Downloads\Bismillah-Plastics-CRM-v0.8.1-UIUX-update.zip'
$stage = Join-Path $env:TEMP ('BismillahUi-' + (Get-Date -Format 'yyyyMMdd-HHmmss'))
Expand-Archive -LiteralPath $zip -DestinationPath $stage
robocopy (Join-Path $stage 'Bismillah-Plastics-CRM-Share') $project /E /XD node_modules dist .git /XF .env .env.auth-test
if ($LASTEXITCODE -ge 8) { throw 'Source copy failed' }
@(
  'apps\web\src\features\foundation\FoundationPage.tsx',
  'apps\web\src\lib\api.ts'
) | ForEach-Object {
  if (Test-Path -LiteralPath $_) { Remove-Item -LiteralPath $_ }
}
git status --short
git diff --check
npm ci
npm run db:generate
npm run db:status
npm run check
npm audit
```

The schema and migrations are identical to the v0.8.0 development build. On an already migrated database, this update has no migrations to apply. A new installation should follow the database and MFA setup in [the earlier Windows guide](install-v0.8.md), using the 0.8.1 full archive as its source. Run `npm run db:deploy` on a new local database.

Use separate PowerShell terminals for the API and the web development server.

```powershell
Set-Location 'D:\Bismillah-Plastics-CRM'
npm run dev:api
```

```powershell
Set-Location 'D:\Bismillah-Plastics-CRM'
npm run dev:web
```

Open `http://127.0.0.1:5173`. For the PostgreSQL integration suite, use an empty, dedicated `bp_crm_auth_test` database. Put its local URL in the ignored `apps/api/.env.auth-test` file.

```powershell
npm run auth:test:deploy
npm run auth:test:db
```

## Acceptance

- Open Customers, type a search, change status and sort direction, and move to another page. Scroll within the list, open a row away from the name cell, and use Back. Repeat with browser Back and then with the row’s Edit action. Check the previous URL, row focus and scroll position.
- Open a posted invoice from a customer ledger, then a receipt from that invoice where available. Use Back at each level. Confirm the exact invoice and customer statement return.
- In an invoice or purchase form, search for a product in the combined selector. Use arrows and Enter, Escape, multiple result pages, and Retry after a failed request. Clear an optional selection and confirm an empty required selection blocks posting.
- Post a small invoice and receive a purchase in an evaluation database. Check totals, inventory movements and print output. Inspect dashboard and navigation in narrow and wide windows.
- Before publishing anything, review the staged changes and commit a local development checkpoint. Tag it as development only after your acceptance tests pass.

```powershell
git add -A
git diff --cached --stat
git commit -m "Update ERP interface and record navigation"
git tag -a v0.8.1-dev.1 -m "UI and navigation development checkpoint"
```
