# Remediation register and verification report

Covers the audit of 40 findings in `docs/audit`, the work done against commit `5d7a7ee`, the business decisions of 27 December 2026, the independent check that followed, and what was
found along the way. Last full run: 27 December 2026, on Windows 11, Node 24.15.0, PostgreSQL 18.4, Flutter 3.47.8.
Nothing here has been deployed, and no real business data or remote database was used.

## How to read "Proof"

- **Failed first**: the regression test was run on the old code and failed there, then passed.
- **Audit**: the audit reproduced the defect at runtime; our test covers the fix, but was not itself seen failing on the old code.
- **Source**: the defect was confirmed by reading the code. The test covers the new behaviour.

Every test named here passes in the last full run. Backend tests are in `apps/api/test`, phone tests in
`apps/mobile/test`, web tests in `apps/web/test`.

## Findings from the audit

| ID | Sev | Condition and cause | Correction | Proof and test | Status |
| --- | --- | --- | --- | --- | --- |
| SEC-01 | P1 | The native-client header skipped the browser CSRF check even with a browser cookie | Bypass needs a bearer token; cookie and bearer together are refused (400) | Audit; `remediation` | Resolved |
| SEC-02 | P1 | A phone session could be renewed for ever | Renewal stops 90 days after sign-in and is race-safe | Source; `security` | Resolved |
| SEC-03 | P2 | One global login quota; unbounded password hashing | Limits per email and address, account, and address; two hashes at a time; bad codes counted across challenges | Source; `security` | Resolved. Limits are per process |
| SEC-04 | P2 | Permission checked before the posting queue, not when the write ran | Access is re-read inside the locked transaction | Source; `security` | Resolved for postings. Master records and customer prices still rely on the check at the door |
| SEC-05 | P2 | A temporary password gave full access | It opens only the change-password step, on both clients | Source; `security`, browser | Resolved |
| SEC-06 | P2 | No session list, no clean-up | List, end one, end all; expired rows swept | Source; `security`, browser | Resolved |
| FIN-01 | P1 | Receipts accepted on reversed and reversing invoices | Refused with `INVALID_STATE`; one shared state rule | Failed first; `remediation` | Resolved |
| FIN-02 | P1 | Reversed documents counted as open | Counts use the effective state | Failed first; `remediation` | Resolved |
| FIN-03 | P1 | Product sales ignored invoice discounts and charges | Gross and net shown; net adds up to invoices to the paisa | Failed first; `remediation` | Resolved |
| FIN-04 | P1 | Profit uses a hand-entered standard cost; damage was not expensed | Standard cost kept. Damage is an inventory loss at the cost when posted, shown apart from cost of goods and expenses; figures labelled estimates | Hand-calculated; `settlement`, `finance` | Resolved as decided |
| FIN-05 | P1 | Old receipts have no account, so could not be reversed | They can be; no account is guessed | Source; `upgrade` | Resolved. See Manual review |
| FIN-06 | P2 | Period figures mixed with today's balances | Balances and stock are as of the end date, returned as `asOf` | Source; `finance` | Resolved |
| FIN-07 | P2 | General payments settled no document | The user allocates them to chosen documents, on both clients | Hand-calculated; `settlement`, `mobile-client`, browser | Resolved as decided |
| FIN-08 | P2 | Openings only one way; no partial returns | Opening credits, advances and account corrections; partial sales and purchase returns with refunds | Hand-calculated; `settlement`, `mobile-client`, browser | Resolved as decided |
| FIN-09 | P2 | Receipt reversals sorted at the receipt's time | Own time stored and used | Source; `finance` | Resolved for new reversals |
| FIN-10 | P2 | The phone showed a missing amount as zero | It is an error, or "Unavailable" where the API allows none | Failed first; `reliability`, `fixtures/money.json` on both clients | Resolved |
| DB-01 | P1 | Bundle and unit quantities mixed after cutover | Reversals restore units; old quantities labelled | Source; `upgrade` | Resolved |
| DB-02 | P2 | Upgrades tested only on an empty database | A populated legacy database is upgraded and traded on | Source; `upgrade` | Resolved for the fictional legacy data tested |
| DB-03 | P2 | Database accepted impossible rows | Check constraints on kinds, drafts and reversals | Source; `finance` | Resolved for new rows |
| API-01 | P1 | Customer price list returned 500 | Removed column no longer read | Failed first; `remediation` | Resolved |
| API-02 | P1 | Replies undocumented or wrongly documented | Every operation has typed replies, checked against real ones | Source; `contract` | Resolved |
| API-03 | P2 | No search or status filters | Added; also `GET /erp/requests/{id}` | Source; `finance` | Resolved |
| API-04 | P2 | Clients worked out state themselves | `effectiveStatus`, `outstanding`, `acceptsPayment`, `reversible` | Source; `finance` | Resolved |
| MOB-01 | P1 | Each payment retry used a new key, so could pay twice | One key and body until the answer is known | Failed first; `reliability`, API `finance` | Resolved |
| MOB-02 | P1 | The body could change after an uncertain save; lost if the app closed | Written to secure storage before sending; finished or discarded explicitly | Source; `submission` | Resolved |
| MOB-03 | P2 | A mistyped code signed the person out | Only a dead session does | Failed first; `reliability` | Resolved |
| MOB-04 | P2 | Renewal only at launch; cached data not tied to a person | Renewal on resume and every 12 hours; data keyed by account | Source; `submission` | Resolved |
| MOB-05 | P2 | Pickers cut off long lists | Paged pickers with search as you type | Source | Resolved |
| MOB-06 | P2 | Only the first page of ledgers and reports | All paged, with date ranges | Source | Resolved |
| MOB-07 | P2 | No customer prices, receipts, opening stock or bill choice on the phone | Added | Source; `submission` (routes) | Resolved |
| MOB-08 | P2 | Account security and new users only on the web | Added | Source | Resolved |
| MOB-09 | P2 | A late page overwrote newer results | Late answers are dropped | Failed first; `reliability` | Resolved |
| WEB-01 | P2 | An uncertain save was lost on reload; forms could be left silently | Kept per account until settled; leaving asks first | Source; `submissions`, browser | Resolved |
| WEB-02 | P2 | Exports could mix two moments; reprints used today's details | Exports start again if the list changes; new documents keep the names and addresses they were issued with | Source; `export`, `settlement`, browser | Resolved. Older documents: see Definitions |
| WEB-03 | P3 | Payment forms on reversed invoices | Pages follow `effectiveStatus` | Source; browser | Resolved |
| OPS-01 | P2 | Health proved little; bad MFA key found late | `/health/ready`; production will not start without a valid key | Source; `security` | Resolved |
| OPS-02 | P2 | No runbook or restore drill | `docs/operations.md`; `backup` test restores a dump and signs in | Drill run | Resolved in the repository. Schedules, alerts and storage need setting up on the host |
| PERF-01 | P2 | One posting lock; growing reads | Measured again with allocations and returns, below. Lock kept | Measured | Deferred with justification |
| REL-01 | P2 | Versions disagreed | All `1.2.0-dev.1`, guarded by a test | `openapi` | Resolved. No tag was touched |
| QA-01 | P2 | Tests missed negative cases | See Verification | - | Resolved |

## Found during the work

| ID | Sev | Condition | Correction | Proof and test |
| --- | --- | --- | --- | --- |
| NEW-01 | P2 | Some phone screens kept old balances after a posting | Every posting refreshes what it affects | Source; no dedicated test |
| NEW-02 | P3 | The phone repeated refused reads automatically | Only lost connections and server errors are retried, twice | Test only run on new code; `reliability` |
| NEW-03 | P2 | Editing an employee on the phone overwrote the joining date | Kept | Source; `submission` |
| NEW-04 | P3 | The phone's Cash and Bank tiles led nowhere | Fixed | Source; `submission` |
| NEW-05 | P2 | The web change-password form existed but was never shown | Shown, and used for temporary passwords | Source; browser |
| NEW-06 | P2 | On the web, typing 3 into a quantity of 1 gave 13 | Entering a number field selects it | Seen in Chrome; browser |
| NEW-07 | P3 | A phone in another time zone offered the wrong latest date | Factory date used | Source; no dedicated test |
| NEW-08 | P4 | The sign-in page said "Local development" and an old version when deployed | Shows the release version | Source; no dedicated test |
| NEW-09 | P2 | The phone's profit statement deducted returns and discounts a second time in its lines, so they did not add up to the profit shown | Starts from net sales; returns and discounts are explained below | Read in the code; `settlement_test.dart` checks the lines add up |
| NEW-10 | P1 | Released phone apps, and browser tabs left open, work out "outstanding" as total less receipts. After an allocation or return they would show wrong balances with no warning. Our earlier report said balances came from the server; for invoices that was wrong | The API stops clients that do not say they understand the new records, with a message to update | Seen with the real 1.1.0 app on an emulator and the real 1.1.0 web app in Chrome; `hardening` |
| NEW-11 | P2 | The new phone app still showed a kind it does not know as an expense | Shown as "Record this app does not know", with no actions | Read in the code; `settlement_test.dart` |
| NEW-12 | P2 | Damage without a saved cost could only be fixed by reversing it and entering it again, which moved stock and changed other periods | The cost is supplied beside the entry, with a reason, person, date and previous value | `hardening`, `settlement_test.dart`, browser |
| NEW-13 | P2 | A refund could be dated to a day when its credit still settled a document, so past reports understated unallocated credit | Refused | Failed first; `hardening` |
| NEW-14 | P2 | On a small phone, or with large text, the status filter ran off every main list, and the state of a transaction off its row | Both wrap | Failed first, on an emulator; `layout_test.dart` opens every screen in three sizes |
| NEW-15 | P2 | A failed posting left a log line that named neither the operation nor the kind of error, so it could not be alerted on | Method, route pattern and error class are logged, never values | Read in the code; `hardening` |
| NEW-16 | P3 | Statements called a payment `CUSTOMER_PAYMENT-16` while the voucher says `REC-16` | The voucher number | Seen in an exported file; `acceptance` |
| NEW-17 | P3 | Status 500 was missing from the contract | Documented, with what to do about a posting | Failed first; `hardening` |
| NEW-18 | P3 | The database test runner printed PASS for a file whose tests were skipped | Skipped tests are listed | Seen in its output |

All are resolved.

## Decisions made

The five open questions of the first round were decided on 27 December 2026: keep standard cost and expense damage; manual
allocation; partial returns with refund or credit; openings in both directions; details kept at issue. Nothing is waiting.

## Definitions

**Profit**, for the dates chosen, always an estimate because cost is the standard cost typed on each product:

| Line | How it is worked out |
| --- | --- |
| Net sales | invoices - whole reversals - partial returns, each on its own date, after discounts and charges |
| Cost of goods sold | units sold x cost saved on the invoice line, less units returned x **the same saved cost** |
| Gross profit | net sales - cost of goods sold |
| Inventory loss | damaged units x standard cost **when the damage was posted**, plus units customers returned damaged x their cost at sale |
| Net profit | gross profit - inventory loss - operating expenses |

- Changing a product's cost changes no past figure. Reversing damage takes back the loss first recorded, not today's cost.
- **A cost supplied later** counts from the day of the damage. It is possible only where none was saved; the saved line stays empty, stock and
  dates do not move, and a mistake is put right by supplying another. A cost that was saved at posting cannot be replaced.
- An unknown cost is never zero. A sale without one hides cost and profit; damage without one hides the loss and net profit.
- A unit is in one line only: returned goods leave cost of goods, and only the damaged ones become a loss. **Do not also enter
  damage as an expense**, or it counts twice. The same goes for wages or power already inside a standard cost.
- Stock adjustments (count corrections) are not a loss. Record broken or lost goods as damage.
- Services and supplies on a purchase bill are an operating expense on the bill date (since materials, `docs/manufacturing.md`).
- Materials bought, payments, allocations, refunds, transfers, owner money and every kind of opening are never profit.
- **Stock value** is units on hand x today's standard cost, so it does move when a cost is edited. For a past date it uses
  that day's units at today's cost.

**Balances**

- What is owed is positive, credit and advances are negative. For each customer and supplier:
  `balance = outstanding documents (with openings) - unallocated credits`. Tests check this after every step.
- **Allocation** matches a payment or credit to documents the user picks. It moves no money and changes no balance or profit.
  It can be removed with a reason; both are kept and audited. Reversing the payment removes its allocations.
  Allocations are dated the day they are made, so a past-dated report shows what was matched then.
- **Partial return**: rate, discount, charges and cost come from the original line. Shares are rounded on the running total, so
  returning everything in several parts gives back the invoice exactly. The value first lowers what is outstanding on that
  document; the rest is credit, which can be refunded from or into an account, allocated, or left.
- Damaged units returned by a customer do not enter stock. Goods can go back to a supplier only while they are in stock.
- **Undo order**: refunds, then returns and receipts, then the invoice or bill.
- Stock and account balances cannot go below zero on any business date. Originals are never edited.

**Rounding.** Money is whole paisa. A rate times a quantity is exact. Shares of a discount or charge are worked out on the running total returned so
far and rounded half up, and each return gets the difference to the one before. So parts never add up to more or less than the document. Amounts
with more than two decimals are refused, not rounded. Checked with 14 random invoices, each returned in random parts until nothing was left.

**Openings.** Customer owed us / we held their credit; we owed supplier / we had paid in advance; an account's opening is corrected
by a dated entry saying it was too low or too high. An opening for a party is corrected by reversing it and entering it again.

**Details at issue.** New documents keep the business and party name, address, contact and footer. Documents from before this release
kept only the party's name; for the rest, screens and prints use today's details and say on screen that the original ones were not recorded.
CSV and Excel exports hold list figures and names, not letterheads.

**If FIFO or average cost is wanted later**: cost is saved per line at posting, so a new method would fill the same column from a
cutover date and past figures would stay as they are. Nothing of it is built.

## Database

Four new migrations. None changes an existing value, and no earlier migration was touched.

| Migration | What it does |
| --- | --- |
| `20261227070000_integrity_and_sessions` | Three columns, two views, five check constraints; drops two unique indexes (the service now allows one opening balance) |
| `20261227080000_transaction_kinds` | Adds the new transaction and movement kinds. Separate, because PostgreSQL cannot use a new kind in the transaction that adds it |
| `20261227090000_settlement_returns_snapshots` | `payment_allocations`; columns for credits, returns, saved costs and details at issue; checks that stop an invoice being settled twice over; the party view |
| `20261227100000_cost_corrections` | One new table. It is never updated, only added to |

The rules about the shape of transactions are `NOT VALID`: they hold for new and changed rows and do not judge history.
Adding the generated `settled` column rewrites the invoice table, which locks it for a moment. Deploy when nobody is posting.

**Review by hand after deploying** (queries in `docs/operations.md`):

- receipts with no account: they lower customer balances but are in no cash or bank statement. If one is reversed and cash is
  handed back, record that payment separately;
- old rows that break the new rules;
- receipts reversed before this release, whose exact reversal time was never stored;
- **damage recorded before this release has no saved cost**, so inventory loss and net profit are unavailable for periods containing
  it. Open each under Damaged stock and supply what a unit cost then, from a bill. Nothing is suggested, because today's cost may differ;
- general payments from before this release are all unallocated. Allocate the ones that matter.

## Verification

| Kind | Check | Result |
| --- | --- | --- |
| Unit and contract | API `npm run check` | 44 of 44 |
| Unit | Web, with typecheck and build | 36 of 36; one chunk is over 500 kB |
| Unit and widget | Flutter, analyzer clean | 86 pass, 5 skipped here because the API suite runs them |
| Database and HTTP | 20 files on throwaway PostgreSQL clusters | 19 files pass; `device` is skipped unless a device is named |
| Security | `hardening`: all 81 operations called without a session, with nonsense, and with forged browser requests | Only sign-in, sign-out and health answer strangers; no 5xx; every forged write refused |
| Browser | Chrome, React app: 52 pages at 1280 and 360 px, 15 workflows, and the factory month with its exports | pass, no console errors |
| Browser | Edge: 6 workflows for allocation, returns, openings, printing and profit. It shares Chrome's engine | pass |
| Emulator | Android 17, Pixel 7 image: `device`. Every section twice, once small with large text; real storage, keyboard and network; a lost reply; a restart; no connection | pass; no password, email or customer name in the device log or readable preferences |
| Old clients | The real 1.1.0 phone app and web app on the new API; installing 1.2 over 1.1 | as in `operations.md`; still signed in after the update |
| Build | Signed release APK | builds; signed with the release key, not debuggable, network permission only. No secret from this PC in it or in the web build. Made with a placeholder address and not kept, so it is not the APK to hand out |
| Packages | `npm audit` | 0 known vulnerabilities |

**Skipped:** `device` without a device, and the five phone phases in an ordinary `flutter test`. Nothing else.

### The factory month, worked out on paper first (`acceptance`)

A fictional plastics maker, in PKR: openings both ways, a raw material purchase and its use, production, cash and credit sales, payments, allocations,
damage, returns on both sides, refunds, a mistaken invoice and expenses. The arithmetic is written at the top of `apps/api/test/acceptance.mjs`.

| Figure | On paper | API, web session and phone session | React pages | Phone app |
| --- | --- | --- | --- | --- |
| Net sales | 93,640 | 93,640 | same | same |
| Cost of goods sold | 58,000 | 58,000 | same | same |
| Gross profit | 35,640 | 35,640 | same | same |
| Inventory loss | 3,600 | 3,600 | same | same |
| Expenses | 22,500 | 22,500 | same | same |
| Net profit | 9,540 | 9,540 | same | same |
| Purchases, net | 112,800 | 112,800 | - | - |
| Cash / bank | 170,800 / 345,500 | same | same | same |
| Customers | -10,000 and 26,640 | same | same | same |
| Suppliers | 71,600 and -15,000 | same | same | same |
| Stock in units | 161, 100, 300 | same | same | same |
| Stock value | 154,400 | 154,400 | - | - |

"Same" means read from the page or the app and compared, not assumed. The CSV of a customer statement holds the same lines and closing balance.
Raw material use is a stock adjustment, since automatic consumption is not part of this release.

### The 25 required cases

| Cases | Where |
| --- | --- |
| Cost changes, damage, damage reversal, unknown cost (1-4) | `settlement`, `finance` |
| Allocation: partial, many documents, unallocated, concurrent, removed (5-9) | `settlement` |
| Lost response (10) | `finance` for the API, `reliability_test.dart` and browser for the clients |
| Sales, repeated, excess, purchase and damaged returns (11-15) | `settlement` |
| Refunds, credits, supplier credits, openings (16-19) | `settlement` |
| Details at issue (20) | `settlement`, browser, `settlement_test.dart` |
| Populated old database upgraded, then allocated and returned against (21) | `upgrade` |
| Phone and browser agree (22) | `mobile-client` |
| Rollback of a refused posting, repeats, races (23-24) | `settlement`, `finance` |
| Reconciliation (25) | `settlement`, after every step |

### Worked example, phone and browser on one database (`mobile-client`)

Cost 60, price 100. 10 sold on credit and 1,300 taken on account. The phone allocates 1,000, takes 4 back (1 broken), refunds 150,
and returns 7 of 10 bought at 60 against a bill with 400 still owed.

| Figure | By hand | System |
| --- | --- | --- |
| Net sales | 1,000 - 400 = 600 (nothing else net that day) | 600 |
| Cost of goods sold | 6 x 60 | 360 |
| Inventory loss | 1 x 60 | 60 |
| Net profit | 600 - 360 - 60 - 100 expenses | 80 |
| Cash | 400 + 1,300 - 150 | 1,550 |
| Customer credit | 300 left + 400 returned - 150 refunded | 550 |
| Supplier advance | 7 x 60 - 400 | 20 |

### Recovery drill, on a fictional database

| Step | Result |
| --- | --- |
| A month entered through the previous API | Customer 700, supplier 140, cash 1,260, bank 4,800, stock 63, net profit 650: as on paper |
| Backup, restored into a second database | Same books |
| New migrations | 2 seconds; same balances. Net profit becomes unavailable because old damage has no cost |
| Previous API on the migrated database, **before** any new record | Same books, and posting works |
| Allocation, two returns, damage and a cost correction on the new API | As on paper: net profit 325 |
| Previous API **after** that | **Unsafe.** Its transaction list fails with 500, and it shows sales 1,950 and profit 640 instead of 1,750 and 325. An earlier probe also cancelled a settled invoice |
| New API started again (fix forward) | Same books as before the detour |
| Restore of the first backup | The opening books exactly; **the four entries made since are gone** |
| Restored copy migrated again | Works |

The previous API was the last commit before this work, which has the same migrations as v1.1.0. The drill was a one-off script. Its lasting parts are the
`backup` and `upgrade` tests.

**Money.** `finance` compares every statement with results worked out by hand; `mobile-client` does the same across both clients.

**Speed.** Median and 95th percentile in ms, 20 calls each, over HTTP. AMD Ryzen 5 7535HS, 15 GB, Windows 11, PostgreSQL 18.4 on the same PC with
disk syncing off, one API process, nothing else running. Each 1,000 invoices come with 2,000 stock movements and about 1,150 payments, bills and expenses.

| Invoices (database size) | 1,000 (13 MB) | 5,000 (21 MB) | 20,000 (47 MB) | 50,000 (101 MB) |
| --- | --- | --- | --- | --- |
| Dashboard, this month | 48 / 56 | 87 / 97 | 357 / 406 | 732 / 749 |
| Dashboard, all time | 63 / 74 | 137 / 159 | 554 / 641 | 1,523 / 1,623 |
| Sales by product | 21 / 29 | 57 / 61 | 201 / 223 | 609 / 778 |
| Invoice search | 8 / 9 | 12 / 18 | 26 / 29 | 56 / 67 |
| Product search | 6 / 7 | 5 / 6 | 5 / 6 | 5 / 5 |
| Customer statement | 11 / 12 | 10 / 14 | 15 / 20 | 99 / 194 |
| Supplier statement | 7 / 8 | 7 / 8 | 8 / 11 | 11 / 13 |
| Cash statement, every sale in one account | 12 / 15 | 27 / 34 | 94 / 101 | 294 / 344 |
| Post an invoice | 29 / 31 | 26 / 31 | 27 / 37 | 26 / 49 |
| Post an expense | 21 / 23 | 24 / 25 | 41 / 52 | 89 / 96 |
| Ten people posting: per second, median, p95 | 41, 224, 339 | 37, 234, 402 | 20, 468, 556 | 12, 761, 1,017 |
| Ten people opening the dashboard: median, p95 | 149, 204 | 382, 434 | 1,605, 1,671 | 3,620, 3,770 |

This does not replace the earlier 210 / 412 ms: that set had fewer payments and no bills. A hosted database will be slower. **PERF-01 stays deferred.** Three
index lookups for every invoice ever issued make up a third of the dashboard. Joining instead saves about 100 of 410 ms at 20,000 invoices, but slows the view of one
customer and changes the query all settlement rests on. Do it, or limit the dashboard to open documents, when the real dashboard passes a second.

**Tests whose expectations changed**, because they fixed a defect in place: three in `dashboard_test.dart` and one in
`transaction_test.dart` expected missing amounts to become zero (FIN-10); `query_contract_test.dart` knows the new filters.
In `finance`, one net profit went from 550 to 250 because five damaged units at 60 are now a loss, as decided (FIN-04).

**Not done, and why**

| Not done | Why |
| --- | --- |
| Staging, hosting, HTTPS and cookies on the real hosts, alerts, backup schedule | Needs your accounts and approval |
| `TRUST_PROXY_HOPS` | Can only be measured on the host. The procedure was tried locally with a chain of proxies |
| Physical phone | None was connected. An emulator is not a phone |
| Firefox and Safari | Not installed here; installing needs your approval. iOS is not built |
| Upgrade of a copy of the real database | No real data was used. The fictional upgrade does not prove that old rows are clean; the queries in `operations.md` do |
| Outside security test | Not ours to do |

**Known, accepted**

- An invoice receipt and a general payment are both numbered `REC-` from separate series, so two papers can share a number. Changing it would renumber documents already handed out.
- An old browser tab shows a general error, not the advice to reload. It shows no wrong figure.
- Browser, drill and speed scripts were one-off and are not in the repository. There is no CI; the commands above are run by hand.

## Release readiness

**Ready for controlled staging. Not ready for production, and not to be tagged v1.2.0 yet.** No known defect that affects figures, security or data is open. What is
left needs the real hosts, a phone, a copy of the real data and the owner's agreement with the figures: the checklist in `docs/operations.md`.
