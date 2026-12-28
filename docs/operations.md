# Deployment, backup and recovery

Commands are for PowerShell. Replace names in capitals. Never paste a password into a file that is committed.

## Before a release

```powershell
npm ci
npm run check
npm run test:db:isolated -w @bp/api
Set-Location apps\mobile; flutter analyze; flutter test; Set-Location ..\..
```

Rehearse on a staging copy first: its own database, its own MFA key, HTTPS.

## Settings that matter

| Setting on the API host | Value |
| --- | --- |
| `NODE_ENV` | `production` |
| `HOST`, `PORT` | `0.0.0.0`, and the port the host expects |
| `DATABASE_URL` | Session pooler or direct address, port 5432, password percent-encoded |
| `ALLOWED_ORIGINS` | The exact `https://` address of the web app. Several are separated by commas. No wildcard |
| `MFA_ENCRYPTION_KEY` | 64 hex characters. **New: production will not start without it.** It must be the key already in use; a different one locks everybody out |
| `TRUST_PROXY_HOPS` | **New. Must be measured**, see below. Until then leave it out |
| `DB_STATEMENT_TIMEOUT_MS`, `DB_CONNECT_TIMEOUT_MS` | Optional. 15000 and 10000 in production |

The web app has no secrets: its only setting is the API address in `apps/web/vercel.json`. The phone's is `API_BASE_URL`, given when building.

**Run one API instance.** Sign-in limits are counted in memory, so two instances would allow twice as many tries and a restart forgets them.

Give the running API a database user that can read and write rows but not change tables, and run migrations as the owner.

## Release order

1. **Back up** (below) and check the file is not empty.
2. **Migrate**: check which database `DATABASE_URL` names, then `npm run db:deploy`.
3. **API.** Wait for `GET /api/v1/health/ready` to return 200. It checks the database, the latest migration and the MFA key.
4. **Web.** It needs the new API, so never the other way round. Ask everybody to reload the page.
5. **Phone.** Raise the build number after `+` in `pubspec.yaml` for every APK handed out. Install it on **every** phone.
6. Only then use allocations, returns, refunds, opening credits or damage. The first one closes the CRM to older phone apps, see below.
7. Compare the dashboard's cash, bank, receivable, payable and stock with the figures noted before step 1.

### Materials and manufacturing

1. Decide between a clean start and keeping the data (`docs/manufacturing.md`).
2. Finish or cancel purchase drafts before the upgrade. Afterwards a draft with products can only be cancelled.
3. Migrate, then API, web and phones as above. The migrations add tables and one empty column; no row changes.
4. Set "Made from" on every product that will be produced, add the materials and enter their opening stock.

## Older apps and open browser tabs

Versions before 1.2 work out what an invoice owes as total less receipts and have no line for inventory loss. Once an allocation, a return,
a refund, a new kind of opening or damage with a cost exists, they would show wrong figures without a warning. Installing a new APK does
not remove the old one from other phones. So the API decides:

| Client | Before the first such record | After it |
| --- | --- | --- |
| Phone app 1.0 and 1.1 | Works as before | "This version would show wrong balances ... install the latest app". Signing in still works |
| Browser tab open since before the upgrade | Works as before | "Couldn't load this view" until the page is reloaded |
| Phone app and web 1.2 | Everything | Everything |

The same happens to every build without materials, 1.2 builds from before them included, as soon as the first material is added.

There is no version number to maintain. Clients say what they understand with the header `X-BP-Features: settlement,materials`, and the rule is in
`requireCurrentApp` in `apps/api/src/auth/auth.service.ts`. The lowest phone version for continued use is therefore 1.2.0. If a phone
holds an unconfirmed entry from 1.1, finish it before updating: that version kept it only while it was open.

## Measuring TRUST_PROXY_HOPS

The browser reaches the API through Vercel (`apps/web/vercel.json` rewrites `/api` to the Render host). The phone uses whichever address it
was built with. The Render host is public, so anyone can also call it directly.

What is known: Vercel replaces the client address it receives, so it cannot be faked there
([Vercel](https://vercel.com/docs/headers/request-headers)). On Render, a forged `X-Forwarded-For` is kept and further addresses are added
after it, according to [a user report](https://community.render.com/t/accessing-client-ips-in-a-node-express-app/36282), and another user
[got the right address only with 3](https://community.render.com/t/what-number-of-proxies-sit-in-front-of-an-express-app-deployed-on-render/35981).
We found no figure promised by Render, so do not copy one. Measure on the **staging** API, calling its own Render address:

1. Set `TRUST_PROXY_HOPS=1` and restart. `NODE_ENV` must be `production`; the setting is ignored otherwise.
2. Run this. Every try is a different made-up account and forged address, so only the limit of 30 a minute for one address can stop it:

   ```powershell
   $api = "https://STAGING-API-HOST/api/v1"
   1..35 | ForEach-Object {
     $body = @{ email = "probe$_@example.invalid"; password = "not a real password" } | ConvertTo-Json
     try { Invoke-WebRequest "$api/auth/login" -Method Post -ContentType application/json -Body $body -UseBasicParsing `
       -Headers @{ "X-BP-Client" = "native"; "X-Forwarded-For" = "203.0.113.$_" } | Out-Null }
     catch { [int]$_.Exception.Response.StatusCode }
   } | Group-Object | Select-Object Name, Count
   ```

3. If 429 appears, straight away sign in from a phone on mobile data, using the Render address. If that works, this number is right. If it is
   also refused, everybody shares one address: raise the number by one, restart and repeat.
4. **If 429 never appears, the number is too high**: a caller can choose their own address. Use the one below it.

Choose the number for the direct route, never a higher one to suit Vercel. The cost is that browser users arrive under Vercel's addresses and
may share the 30 tries a minute. The limits for each account do not depend on this. Repeat after changing host or plan.

## If it goes wrong

Migrations only go forward; there is no script to undo them. What is possible depends on one thing: has anyone used the new features?

```sql
SELECT (SELECT count(*) FROM payment_allocations) AS allocations,
  (SELECT count(*) FROM business_transactions WHERE kind IN ('SALE_RETURN','PURCHASE_RETURN','CUSTOMER_REFUND','SUPPLIER_REFUND',
    'CUSTOMER_OPENING_CREDIT','SUPPLIER_OPENING_ADVANCE','ACCOUNT_OPENING_CORRECTION')) AS new_records,
  (SELECT count(*) FROM cost_corrections) AS cost_corrections,
  (SELECT count(*) FROM materials) AS materials;
```

- **All zero:** put the previous web build back, then the previous API. Tested on the migrated database. Temporary passwords give full
  access while it runs.
- **Any above zero: do not start the previous API.** It ran in a test, but showed wrong profit and cancelled a settled invoice.
  Reversing the new records does not help, since they stay in the history. Two ways remain:

| | Fix forward (preferred) | Restore the backup |
| --- | --- | --- |
| What happens | A corrected version of the new API on the same database | The books as they were before the migration |
| What is lost | Nothing | **Everything entered since.** This is not a lossless step |
| When | Almost always. The figures in the database stay right even while a screen is wrong | The data itself is damaged |
| Who decides | Whoever maintains the CRM | **The owner, in writing**, knowing which hours of work must be entered again |

### After a restore

1. Before restoring, stop the API and dump the current state as well. Keep that dump.
2. Restore into a **new** database and check it there. Never restore over the only copy.
3. List what is missing, from the dump of step 1:

   ```sql
   SELECT number, kind, date, party_name, amount, reference FROM business_transactions WHERE created_at > 'TIME OF BACKUP' ORDER BY number;
   SELECT number, date, customer_name, total, received FROM sale_invoices WHERE created_at > 'TIME OF BACKUP' ORDER BY number;
   SELECT number, date, amount, reference FROM sale_receipts WHERE created_at > 'TIME OF BACKUP' ORDER BY number;
   ```

4. Enter it again with the original dates. Numbers are given afresh, so an invoice already handed out may get another number: write the old one in the notes.
5. Compare cash with the cash box, bank with the bank statement, and stock with a count of the products that moved. The owner signs off before others use it.
6. Phones and browsers sign in again if their session is not in the backup.

To keep the way back open, watch the first day's ordinary work before allowing returns and allocations.

## Backup

```powershell
pg_dump --format=custom --no-owner --file="bp-crm-$(Get-Date -Format yyyyMMdd-HHmm).dump" "postgresql://USER@HOST:5432/DATABASE"
```

- Daily, and before every migration. Keep 14 daily and 12 monthly copies, encrypted, away from the database host.
- **Keep `MFA_ENCRYPTION_KEY` in a password manager, apart from the dumps.** A dump without it restores the books, but nobody can sign in.
- Also keep the Android signing key and its password.

## Restore drill, every three months

```powershell
createdb -h 127.0.0.1 -U postgres bp_crm_restore
pg_restore --exit-on-error --no-owner --dbname="postgresql://postgres@127.0.0.1/bp_crm_restore" FILE.dump
```

Start the API locally against it with the original key, sign in with an authenticator and compare the dashboard. Then delete the copy:
it holds real data. `npm run test:db:isolated -w @bp/api -- backup` rehearses the same steps on fictional data.

## Staging rehearsal

Nothing here has been created yet; it needs your hosting accounts. Use a **separate** database, database user, MFA key and web and API address,
and fictional data. Never point staging at the production database. In order:

1. [ ] Create the empty database. Say its host name out loud before each command that uses it.
2. [ ] Set the API's variables from the table above, with new secrets.
3. [ ] `pg_dump` the empty database and restore it once, to know that the tools and addresses work.
4. [ ] `npm run db:deploy`, then `BOOTSTRAP_ALLOW_REMOTE=1 npm run auth:bootstrap` for the first account.
5. [ ] Deploy the API.
6. [ ] `/api/v1/health/ready` is 200; it turns 503 when the database is stopped; the API refuses to start without the MFA key.
7. [ ] Measure `TRUST_PROXY_HOPS` as below and write it down.
8. [ ] Point a staging copy of `vercel.json` at the staging API and deploy the web app. HTTPS only; cookie `Secure`, `HttpOnly`, `SameSite`.
9. [ ] In a browser: every section, one form in each, a print, a CSV and an Excel file.
10. [ ] Build the phone app with the staging address, signed, and install it on a phone (below).
11. [ ] Enter the factory month in `apps/api/test/acceptance.mjs`, partly on each client.
12. [ ] The figures at the top of that file appear on both, on the dashboard, in the profit statement and in every ledger.
13. [ ] Backup, restore into a second database, sign in there with the same authenticator, same figures.
14. [ ] Alerts arrive when the API is stopped and when a posting fails (below); logs hold no names or amounts; the daily backup has produced a file.
15. [ ] Write down the date, versions, who did it, and every difference found.

The lines below add what only a copy of real data can show. Such a copy is as private as the original.

- [ ] Restore of the newest production dump into it; row counts and dashboard noted
- [ ] `npm run db:deploy`, then the review queries at the end of this file
- [ ] Backup of the migrated database taken and restored elsewhere, and sign-in works with the original MFA key
- [ ] Figures compared: cash, bank, receivable, payable, stock and one customer ledger are the same before and after. Net profit may
      become unavailable where old damage has no cost
- [ ] One of each on fictional records: allocation and its removal, sales return with a damaged unit and refund, purchase return, opening credit
- [ ] After that, customer balance = outstanding documents - unallocated credit on the ledger page
- [ ] A new user with a temporary password must change it, on web and phone; "sign out everywhere" ends the phone session
- [ ] The phone app now in use signs in and shows the same balances, and asks for an update after the first allocation
- [ ] The way back tried once: previous web and API, before any new record
- [ ] Physical phone and signed APK, below

## Physical phone and signed APK

Build on the computer that holds the signing key (see `apps/mobile/README.md`):

```powershell
Set-Location apps\mobile
flutter build apk --release --dart-define=API_BASE_URL=https://STAGING-HOST/api/v1
$tools = (Get-ChildItem "$env:LOCALAPPDATA\Android\Sdk\build-tools" | Select-Object -Last 1).FullName
& "$tools\apksigner.bat" verify --print-certs build\app\outputs\flutter-apk\app-release.apk
& "$tools\aapt.exe" dump badging build\app\outputs\flutter-apk\app-release.apk | Select-String "^package"
```

The certificate must be yours, not `CN=Android Debug`, and the same as on the app already installed. The version code must be higher than its own.

1. Install over the current app. It must update, not ask to uninstall.
2. Sign in with password and authenticator. Close the app and open it again: still signed in.
3. Post an expense, then **turn on aeroplane mode just as you save another**. The app must say it is unconfirmed. Reconnect, finish it, and check it exists once.
4. Do the same with an allocation and a return.
5. Large text, a small screen, keyboard open on the return screen: every button can be reached.
6. Compare the dashboard, one ledger and the profit statement with the browser.
7. End the phone's session from the web. The phone goes to sign-in at its next action.
8. Change the password on the web. The phone must sign in again. A temporary password must be replaced before anything else opens.
9. Mobile data with a weak signal: screens load or say why not, and nothing is entered twice.
10. Leave it overnight. In the morning it opens without a new sign-in.
11. An older app on a second phone asks for an update after the first allocation.

An emulator already did 2 to 6 on a test server: `apps/api/test/device-database.test.mjs` says how to repeat it. It cannot show how a
real keyboard, camera cut-out, battery saver or mobile network behaves.

## Watch

- `/api/v1/health/ready` every minute; alert after three failures. `/api/v1/health` only says the process and database answer.
- **Failed postings.** Alert on every log line with `"event":"http.error"` and a `method` other than `GET`. Example:
  `{"event":"http.error","requestId":"...","status":500,"code":"INTERNAL_ERROR","method":"POST","route":"/api/v1/erp/transactions","error":"PrismaClientKnownRequestError","cause":"P2010"}`.
  Nothing was half recorded, since each posting is one database transaction. Ask the user to finish the entry from "Unconfirmed entries". The error reply carried the same `requestId`.
- More than five `http.error` lines of any kind in five minutes, and `startup.failed`.
- Lines with `"status":409` are refusals such as too little stock. They are normal and need no alert.
- Database storage and connections, and the age of the newest backup.

## Checks after this upgrade

```sql
-- Receipts in customer balances but in no account statement
SELECT count(*), sum(amount) FROM sale_receipts WHERE account_id IS NULL AND reversed_on IS NULL;
-- Each fails if an old row breaks a new rule. Review the rows; do not edit them in place.
ALTER TABLE sale_invoices VALIDATE CONSTRAINT sale_invoice_reversal_shape;
ALTER TABLE sale_receipts VALIDATE CONSTRAINT sale_receipt_reversal_shape;
ALTER TABLE business_transactions VALIDATE CONSTRAINT business_reversal_shape;
ALTER TABLE business_transactions VALIDATE CONSTRAINT business_draft_kind;
ALTER TABLE business_transactions VALIDATE CONSTRAINT business_kind_shape;
```
