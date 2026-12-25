# Architecture decisions — A.2
- Modular monolith: React web, NestJS API, PostgreSQL 18 central database (A.3), Flutter desktop/mobile later.
- npm workspaces and one root lockfile. Node 24 LTS, latest patch recommended. No global CLI required.
- Stable current framework lines, TypeScript 6 for legacy decorator metadata and compiler compatibility. ORM not installed until A.3; evaluate supported Prisma 7 vs current Prisma 8 and verify migrations before selecting.
- Local-only binding, same-origin dev proxy, no real business data before auth.
- Forest Emerald & Slate tokens in web styles; official emblem included. System font for now; final typography and additional UI libraries installed when used.
- Business defaults: PKR, Asia/Karachi, UTC timestamps; date-only business dates separate; NUMERIC money, decimal strings over API; UUID IDs and server-generated references; bundles for finished goods, kg for raw materials, one physical location.
- Transactions must be atomic and idempotent; posted financial/stock corrections traceable. No fake data persistence.
- Offline desktop: encrypted SQLite and PowerSync candidate, subject to validation. Do not let sync bypass server rules.
- Full system scope remains the master blueprint; A.2 intentionally builds only the runnable foundation and smoke test.
