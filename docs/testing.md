# Testing

## Commands

```bash
npm test                       # web: Vitest (jsdom) — src/**/*.test.ts(x)
npm test -w @raderah/api       # API: Jest (ESM) unit + integration against real PostgreSQL 18
npm run lint && npm run typecheck:all && npm run format:check
npm run build:all              # shared → API → web production builds
npm run test:e2e               # Playwright end-to-end journeys (added in Phase 9)
```

Integration tests need a migrated PostgreSQL database (`raderah_test`, created by `npm run db:migrate`
against the URL in `apps/api/.env.test`) and Redis (Phase 1; Garage from Phase 4) — see CI service
containers in `.github/workflows/ci.yml`. SMS and mail are **mock providers** in tests (they record what
would be sent, so tests can read the OTP the API never exposes). `test/migrations.integration.test.ts` creates an **empty** database,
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

## Phase 1 — authentication and identity

| Area | Tests | Type |
| --- | --- | --- |
| Environment hardening for auth (secrets, Redis, providers, https web URL, distinct keys) | `apps/api/src/config/env.test.ts` | unit |
| Deterministic field cipher (round-trip, determinism, tamper + truncated-tag rejection) · base32 · TOTP against **RFC 6238 vectors** · replay window | `crypto/field-cipher.test.ts` | unit |
| Recovery-code generation/normalisation | `auth/mfa-recovery.test.ts` | unit |
| Rate limiting: window, reset, shared across instances (Redis), key isolation, **degraded local fallback** | `ratelimit/ratelimit.integration.test.ts` | integration (Redis) |
| Student OTP: Persian/Arabic digits, HMAC-only storage, cooldown (`Retry-After`), verify + cookies (`HttpOnly`, `SameSite`), wrong/expired/used code, attempt limit, per-phone quota, honest `503` on provider failure, no duplicates | `auth/auth.integration.test.ts` | integration (HTTP + PostgreSQL + Redis) |
| Sessions/CSRF/origin: `401` by default, CSRF header binding, missing/foreign origin, logout, device list + revocation, suspension, expiry, profile | same | integration |
| Staff: invitation → enrolment → session, single-use token/ticket/code, **replay rejected**, recovery codes, lockout (`423` + unlock), password change revokes others, session-kind enforcement | `auth/staff-auth.integration.test.ts` | integration |
| RBAC: students/editors blocked, admins allowed; role hierarchy, MFA reset rules, invitation scope, audit masking | same | integration |
| Web: API client (envelope, CSRF header only on unsafe methods, error mapping) and principal → local-record mapping | `src/lib/api.test.ts`, `src/lib/store.test.ts` | unit (Vitest) |

Run locally in this environment: API **82 tests / 11 suites**, web **16 tests / 4 suites**, all passing
(PostgreSQL 18.7, Redis 7.4.12). Migration drift check exits 0.

Browser end-to-end (headless Chromium via agent-browser against the dev stack: Vite proxy → API →
PostgreSQL/Redis, console SMS): student signup with Persian digits → OTP → name → dashboard, reload keeps
the session, logout clears cookies, anonymous `/dashboard` → `/login` and `/admin` → `/staff/login`;
staff invitation link → password → TOTP enrolment with an independently computed RFC 6238 code →
recovery codes → `/admin`; password + TOTP login; recovery-code login. Zero console/page errors.
(These journeys are scripted with Playwright in Phase 9.)
