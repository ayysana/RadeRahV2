# Testing

## Commands

```bash
npm test                       # web: Vitest (jsdom) — src/**/*.test.ts(x)
npm test -w @raderah/api       # API: Jest (ESM) unit + integration against real PostgreSQL 18
npm run lint && npm run typecheck:all && npm run format:check
npm run build:all              # shared → API → web production builds
npm run test:e2e               # Playwright end-to-end journeys (added in Phase 9)
```

Integration tests need a migrated PostgreSQL database (`test/.env.test`, created by `npm run db:migrate`
against `raderah_test`) and — from Phase 4 — Redis/Garage (see CI service containers in
`.github/workflows/ci.yml`). `test/migrations.integration.test.ts` creates an **empty** database,
applies all migrations and fails if the database drifts from `schema.prisma`.

## Phase 0 — what is covered

| Area | Tests | Type |
| --- | --- | --- |
| Environment validation + production hardening | `apps/api/src/config/env.test.ts` | unit |
| Crypto primitives (OTP digits uniformity, tokens, HMAC, constant-time compare, PII masks) | `common/crypto.test.ts` | unit |
| zod validation pipe → 400 + field details | `common/zod-validation.pipe.test.ts` | unit |
| Health, readiness (200 / 503 on outage), 404 envelope, request id, CORS | `health/health.integration.test.ts` | integration (real DB) |
| System settings (defaults, typed get/set, schema enforcement, public subset) | `settings/settings.integration.test.ts` | integration (real DB) |
| Migrations from empty DB, idempotent deploy, drift, migration history == repo | `test/migrations.integration.test.ts` | integration (real DB, Prisma CLI) |

Run locally in this environment: `24 tests, 6 suites, all passing` against PostgreSQL 18.7.
