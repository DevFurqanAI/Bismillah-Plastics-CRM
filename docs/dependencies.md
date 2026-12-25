# Dependency review — 2026-12-25
Public official references reviewed; package registry access in the authoring container failed (DNS EAI_AGAIN). Exact resolved versions, peer requirements, deprecated transitive packages, integrity and audit results require the first local npm install. Manifest ranges restrict major releases; Vite and TypeScript restrict minor lines. The first local package-lock.json is authoritative; subsequent installs use npm ci.

- Node release schedule: https://nodejs.org/en/about/previous-releases and https://github.com/nodejs/Release (24 maintained through April 2028)
- React: https://www.npmjs.com/package/react (19.3.1 listed)
- Vite: https://vite.dev/releases and https://www.npmjs.com/package/vite (8.4 line); https://github.com/vitejs/vite-plugin-react (6.3 line)
- Tailwind: https://tailwindcss.com/docs/installation/using-vite and https://www.npmjs.com/package/tailwindcss (4.3 line)
- Router: https://reactrouter.com/upgrading/v7 and https://www.npmjs.com/package/react-router (8.5 line)
- Nest: https://docs.nestjs.com/first-steps and https://github.com/nestjs/docs.nestjs.com/blob/master/content/migration.md (12, TypeScript 6)
- TypeScript 6: https://devblogs.microsoft.com/typescript/announcing-typescript-6-0/ ; 7.1 is current but 6 selected for compiler API compatibility, not because it is latest.
- Lucide: https://www.npmjs.com/package/lucide-react (1.96 line; install when used rather than unused dependency)
- PostgreSQL: https://www.postgresql.org/support/versioning/
- Prisma: https://www.prisma.io/docs/orm/release-status (ORM selection deferred to A.3)

Do not use --force or --legacy-peer-deps to suppress compatibility failures. Review npm audit output; do not assume zero vulnerabilities or force-upgrade blindly. Additional UI/auth/database packages are deliberately deferred until needed.

## Stage A.3 — 2026-12-25
- Verified baseline lockfile: Nest 12.7.6, React 19.3.1, React Router 8.5.5, TypeScript 6.0.3, Vite 8.4.6, Tailwind 4.3.5. Existing dependency ranges unchanged.
- Prisma 8 released 22 Dec 2026; Prisma 7 maintained until 22 Jun 2028. Selected 7.10.1 across CLI/client/adapter to retain familiar migration tooling; reevaluate v8 after stabilization. Prisma 6 unsupported. Official https://www.prisma.io/docs/orm/release-status and https://www.prisma.io/docs/guides/v7/frameworks/nestjs ; https://github.com/prisma/orm/releases
- PostgreSQL driver pg 8.x and @types/pg 8.x. https://www.prisma.io/docs/guides/upgrade-prisma-orm/postgresql
- Exact resolution and npm audit must run locally. Upstream release notes report dependency security updates in 7.10.1, but do not assume a clean audit. Do not force-install or suppress warnings.


## Stage A.4 — 2026-12-25
See docs/backend-infrastructure.md for official new dependency sources, verified baseline pins, npm policy and remaining local checks. Temporary root overrides effect 3.22.1 and mysql2 3.25.0 are preserved; npm 11.21.3 resolved the earlier invalid-tree reporting. Do not remove overrides without a fresh audit and regression tests.

## Stage A.5.1 — 2026-12-25
See docs/authentication-foundation.md for Argon2id package, cost policy and local verification. Preserve version-specific Prisma script approvals, explicit Scarf denial and analytics opt-out, root overrides and npm 11.21.3 floor. New native dependency requires local install-script review.
