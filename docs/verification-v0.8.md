# Verification report

Build under test is **0.8.0-dev.1**. Verification ran in Linux Cloud with Node.js 24.22.3, npm 11.19.1, disposable PostgreSQL 18, and headless Chromium. The workspace requires npm 11.21.3 or later by default. The Cloud dependency install used `npm ci --engine-strict=false` with the committed lockfile. Business records and credentials used by verification are excluded from the ZIP.

| Check | Result |
| --- | --- |
| TypeScript checks and production builds | Passed for both NestJS and React/Vite |
| `npm run check` | 28 API tests and 16 web tests passed |
| `npm run db:test` | 1 development database probe passed against a dedicated local test database |
| `npm run auth:test:db` | 9 live PostgreSQL tests passed |
| Database migration deployment | All 10 migrations applied on both empty test databases. Prisma reported the development schema up to date |
| Incremental upgrade | Original seven migrations deployed first in a separate database. A synthetic bundle stock, sale, receipt and agreed-price fixture survived migration with expected unit stock, preserved sale amounts and correct customer balance |
| Dependency audit | 0 reported vulnerabilities at verification time |
| Browser checks | Real login and MFA enrollment, command search, creating a product and supplier, saving and receiving a purchase draft, print layout, 18 business and settings routes, CSV and XLSX downloads with purchase data, and mobile navigation at 390 px |
| ZIP integrity | Archive members verified and the seven original migrations compared byte for byte with the uploaded foundation |

The live database suite exercises partial payment, exact discount and charge arithmetic, account and stock rollback, duplicate request replay, concurrent stock and receipt conflicts, draft isolation, receipt and expense reversal, supplier payments, production, day-end negative-balance prevention, role enforcement, password change, session revocation and core reporting totals. It runs against the named local authentication test database.

The user's Windows PostgreSQL installation and incoming empty business data are evaluation assumptions. No Windows host was available. Manual acceptance on Windows remains open. See [current scope and limits](operations-v0.8.md).
