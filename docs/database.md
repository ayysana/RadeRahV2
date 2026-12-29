# Database — PostgreSQL 18 + Prisma 7

## 1. Stack and connection

- **PostgreSQL 18** (`postgres:18-trixie` image; locally verified with 18.7). The application connects with
  a dedicated role that is **not** a superuser (`raderah`). `max_connections=200` on the server; the API pool
  is `DATABASE_POOL_MAX` (default 10, prod 20) connections per replica.
- **Prisma 7** with the official driver adapter `@prisma/adapter-pg` (no Rust engine). The schema
  (`apps/api/prisma/schema.prisma`) has no `url`; the connection string comes from `prisma7.config.ts`
  (CLI) and `PrismaService` (runtime). Generated client: `apps/api/src/generated/prisma` (ESM, `.js`
  import extension, compiled by `tsc` with the API, never committed).

## 2. Schema evolution policy

Tables are introduced **by the phase that uses them** (no speculative tables); the complete target design
was laid out up-front so later migrations only add tables/indexes — never a redesign. Every model maps to
a `snake_case` table (`@@map`), uses a short sortable id (`@default(cuid(3))`-style / `VarChar(26)`),
`createdAt`/`updatedAt` timestamps, explicit `onDelete` behaviour and named indexes.

Migration rules:
1. Create migrations with `npx prisma migrate dev --name <what>` **against a local database**, review the SQL, commit `prisma/migrations/*` together with the schema change.
2. Never edit an applied migration; add a new one.
3. Deploy with `prisma migrate deploy` (compose `migrate` service runs it before the API starts).
4. CI fails if the database and `schema.prisma` drift (`prisma migrate diff --exit-code`).

## 3. Phase 0 — foundation

| Table | Purpose |
| --- | --- |
| `system_settings` | key/value JSON system settings. Key `VarChar(80)` PK, `value JSONB`, `label`, `group`, `isPublic`, `updatedBy`, timestamps; index on `group`. Only registered keys are accepted (`apps/api/src/settings/setting-keys.ts`). |

Current public keys: `site.name`, `site.tagline`, `site.contactEmail`, `site.contactPhone`.

## 4. Transactions

`PrismaService.transaction(fn, { isolationLevel, timeout, maxWait })` runs an interactive transaction
(default `READ COMMITTED`, 15 s, retried once on serialization failure/deadlock). Business operations that
touch several rows (orders, payments, wallet ledger, enrollments) **must** use it so they are atomic and
race-free; row locks (`SELECT … FOR UPDATE` via `$queryRaw`) protect balances and counters.

Statement timeout 30 s (`DATABASE_STATEMENT_TIMEOUT_MS`), query timeout 60 s.

## 5. Seeds

- `npm run db:seed` (`prisma db seed`) runs `prisma/seed.ts` in `development` mode: settings defaults,
  reference content (approved public content), demo accounts.
- `SEED_MODE=production` inserts **reference content and settings only** — never demo users. With
  `NODE_ENV=production` any other mode is refused.
- Always idempotent (upsert by natural key); CI verifies both modes on fresh databases.

## 6. Backup and restore

See `docs/backup-and-recovery.md` (`scripts/backup.sh`, `scripts/restore.sh`).
