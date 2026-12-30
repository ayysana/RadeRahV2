# RadeRah — Architecture

> رَدِ راه — Persian engineering-education platform (students inside Iran, Persian-first, RTL).

## 1. Shape of the system

A **modular monolith**: one NestJS application (one deployable), one PostgreSQL 18 database,
Redis for shared state, S3-compatible object storage (Garage self-hosted, or an external
S3-compatible provider), and the approved Vite/React single-page app served by nginx.

```
 browser ──https──▶ nginx (SPA static + reverse proxy /api/*, TLS, security headers, rate limits)
                       │
                       ▼
                NestJS API (ESM, /api/v1)  ── REST, server-side RBAC, zod validation
                       │
     ┌─────────────────┼───────────────────┬──────────────────────┐
     ▼                 ▼                   ▼                      ▼
 PostgreSQL 18      Redis 7            S3 (Garage)         External providers
 (Prisma 7,          (rate limits,      (files, images,     (SpotPlayer, SMS,
  driver adapter,     locks, counters    article covers)    payment gateways, SMTP)
  migrations)         across replicas)
```

No service mesh, no microservices: every business module is a NestJS module with its own
controller/service/DTOs, all in one codebase and one transaction boundary (the database).

## 2. Repository layout

| Path | Role |
| --- | --- |
| `index.html`, `vite.config.ts`, `src/`, `public/`, `tsconfig.json` | **The approved frontend** (Vite + React 18 + Tailwind 4 + React Router). Kept at the repository root so the approved static assets (`public/articles/*`) never move. |
| *(removed from this branch)* | Three unrouted legacy pages (`Konkur`, `Seminars`, `Articles`) inherited from the original prototype: never imported by `App.tsx`, absent from the approved preview build, and failing `tsc` (they reference removed symbols). They are removed from the working branch and remain recoverable from `main` (`src/pages/` at commit `7d5cfcc`). |
| `apps/api/` | NestJS API (`src/`), Prisma schema + migrations (`prisma/`), Jest tests (`*.test.ts` next to code, `test/` for infrastructure tests). |
| `packages/shared/` | Contracts shared by web and API: constants, API path helpers, error codes, zod schemas. Built to `dist/` (ESM). |
| `infra/` | `docker-compose.dev.yml`, `docker-compose.prod.yml`, nginx (`nginx.conf`, `snippets/`, `templates-http/`, `templates-tls/`), Garage S3 config (`garage/`), env templates (`*.example`). |
| `scripts/` | `deploy.sh`, `rollback.sh`, `backup.sh`, `restore.sh`, `smoke.sh`, `lib.sh`. |
| `docs/` | This documentation set. |
| `.github/workflows/ci.yml` | CI (lockfile sync → lint/typecheck/format → builds → API tests on PostgreSQL 18/Redis/Garage → **end-to-end in Chromium against the production build** → web tests → Docker + compose validation → dependency audit). |
| `e2e/` + `playwright.config.ts` | End-to-end journeys (student, staff) against the real API with development providers; the setup prepares a dedicated database and the first staff invitation. |
| `Dockerfile` (root) | Web image (Vite build → nginx). `apps/api/Dockerfile` builds the API (`runtime`, `tools` stages). |

npm workspaces (`apps/api`, `packages/shared`) with one `package-lock.json`; every dependency is
**pinned exactly** and `npm ci` is the only supported install. Node runtime is pinned
(`.node-version` = 24, `engines.node >=24.11 <25`).

## 3. Key technical decisions

| Decision | Why |
| --- | --- |
| **Frontend stays at repo root** | The approved design's binary assets (article images in `public/`) are preserved untouched; build output is byte-identical to the approved preview stylesheet (`index-DoYQ-dDP.css`, sha256 `6d1ff244…`) — verified by `CI > build`. |
| **ESM everywhere; relative imports use `.js`** | Prisma 7's generated client is ESM-only (`import.meta`). The API is compiled by `tsc` (`module: NodeNext`), which emits decorator metadata NestJS DI relies on. `tsx` is only used for seeds/scripts. |
| **Prisma 7 + driver adapter (`@prisma/adapter-pg`)** | Rust-free client, pool configured in `PrismaService`, versioned SQL migrations in `prisma/migrations/`. |
| **Zod schemas as DTOs** (`ZodValidationPipe`) | One definition yields validation + types; shared request schemas live in `packages/shared` and are reused by the web forms. |
| **Envelope conventions** | Success: `{ data, meta? }`. Error: `{ error: { code, message, details?, requestId? } }`. Codes in `ApiErrorCode` (`packages/shared`). |
| **Typed settings registry** | `system_settings` is the only "config table": every key is registered in `settings/setting-keys.ts` with a zod schema, a group and a default. No free-form keys. |
| **Garage instead of MinIO** | MinIO's open-source server is archived/unmaintained (no security updates). Garage v2.6 is a maintained S3-compatible server; the storage adapter is generic, so Iranian S3-compatible providers (ArvanCloud, Liara "Space", …) can be configured by environment. |
| **Fail-fast configuration** | `config/env.ts` validates the whole environment at boot; insecure production values (wildcard CORS, missing Redis, console OTP provider, mock gateways…) stop the process before it listens. |
| **Money is decided server-side** (Phase 5) | Integers in toman, a ledger with DB CHECKs and row locks, and one rule for payments: `PAID` only after the gateway's verify call, with the amount we stored — the browser, callback parameters and status fields prove nothing. Gateways sit behind one small interface (`PaymentGatewayProvider`) with two real adapters and a fake one refused in production. |
| **Links from staff are `http(s)`-only, and the web has one door to `href`** (Phase 8) | A stored `javascript:` URL is a stored XSS wherever the CSP is not enforced (dev/preview). The shared schemas refuse anything but absolute `http(s)`; `src/lib/safeUrl.ts` is the single path into `href`/`window.open` (Markdown links, course links, lessons). |
| **Production cookies are `__Host-`** (Phase 8) | SPA and API share one host behind nginx, so no `Domain` attribute is ever needed; `__Host-` makes a planted subdomain cookie unable to shadow the session. `COOKIE_DOMAIN` must be empty in production. |
| **Dependency posture** (Phase 8) | `npm audit` is part of CI; GitHub Actions are pinned to commit SHAs and Dependabot proposes updates (PRs only, merged by a human). Remaining advisories are dev-only or unreachable (`effect`/`mysql2` via Prisma until the Prisma 8 upgrade) — see `security.md` Phase 8. |
| **Object storage behind one port** (`StorageService`) | The same S3 client (`@aws-sdk/client-s3`, path-style, checksums only when required) works with Garage, ArvanCloud, Liara…; an in-memory implementation serves development and tests and is refused in production. Uploads are raw binary bodies with metadata in the query string (no multipart parsing, no temporary files), stored under content-addressed keys so identical files share one object. |

## 4. Module map (grows per phase)

| Phase | Modules |
| --- | --- |
| 0 | `config`, `prisma`, `settings`, `health`, `logging`, `common` (errors, envelopes, zod pipe, request id, crypto) |
| 1 | `crypto` (deterministic field cipher, TOTP), `ratelimit` (Redis, local fallback), `sms`, `mail`, `audit`, `users`, `auth` (OTP, sessions, global guards, MFA, invitations) |
| 2 | `catalog` (public catalog/search/reviews and DTO mappers), `content` (majors, categories, courses, items), `learning` (enrolment, progress, reviews, administration) |
| 3 | `spotplayer` (panel API provider + development mock, licence lifecycle, web-player cookie sync `/spotx`, licence administration) |
| 4 | `storage` (global `StorageService`: s3 / memory drivers, keys, presigned links — signed for `S3_PUBLIC_ENDPOINT`, the public https host nginx proxies to the object store while the API itself talks to the private endpoint), `library` (files: upload, external links, downloads with enrolment rules; articles CMS) |
| 5 | `billing` (`gateways.ts`: ZarinPal / IDPay adapters + fake gateway; `WalletService` ledger; `OrdersService` baskets, wallet payment, delivery; `PaymentsService` initiation, callback, settlement, reconciliation; `InvoiceService`)
| 6 | `settings` gets its HTTP surface (`SettingsController`: public values, admin list, validated updates) and admin aggregates live in `BillingAdminController` (`/admin/stats`); no new module — the admin panel is a consumer of the existing admin routes |
| 7 | `notifications` (`NotificationsService`: event hooks → rows, background mail with per-attempt delivery log and bounded retry job, staff broadcasts; `ContactService`: public contact inbox with sealed contact data). Imported by `billing` and `learning` for the hooks. |

Frontend (Phase 2): the approved pages no longer read the catalogue from the JS bundle. `src/lib/catalog.tsx`
(`CatalogProvider`) loads `GET /catalog` once per app load and exposes majors/courses plus tree helpers;
`src/lib/store.tsx` derives the signed-in user from the principal and the **server's** enrolments and reviews
(`GET /me/enrollments`, `GET /me/reviews`) and calls the API for enrol/review actions. Pages keep the approved
markup and classes; only data sources and functional states (busy buttons, status badges, cancel link,
progress bar, rejection reason) were added. Phase 3 adds one new page in the same visual language — the
learner page `src/pages/Watch.tsx` (`/courses/:major/:cat/:course/watch`) — because the approved design had
no lesson view; it loads SpotPlayer's `app-api.js` on demand (`src/lib/spotplayer.ts`) and reports progress
with a 15 s heartbeat while the page is visible. Phase 4 moves the magazine's four real articles and the
learning files from the JS bundle into PostgreSQL (`articles`, `files`) and the approved `Learn.tsx` /
`Admin.tsx` pages read them from the API (`src/lib/library.ts` maps `FileDto`/`ArticleDto` onto the
approved card markup; article bodies are fetched on open and rendered by `src/lib/md.ts`).

Detailed per-module documentation: see `docs/api.md` (endpoints) and `docs/database.md` (schema).

## 5. Request lifecycle

1. nginx terminates TLS, adds security headers, applies defense-in-depth rate limits, forwards to `api:4000` with `X-Forwarded-*`.
2. Express (NestJS): `trust proxy` (only when `TRUST_PROXY=true`) → helmet → cookie parser → `RequestIdMiddleware` (correlation id `X-Request-Id`) → pino-http request log.
3. Guards (global, in this order): `OriginGuard` (state-changing requests need an allow-listed `Origin`) → `AuthGuard` (session cookie → session row → user; suspended/mismatched sessions revoked; CSRF double-submit on unsafe methods; `@Kinds`/`@Roles`/`@RequirePermission`; every route is protected unless `@Public()`).
4. Route → `ZodValidationPipe` (400 `VALIDATION_FAILED` with `{field: message}` details) → controller → service → Prisma (transactions via `PrismaService.transaction()`).
5. `GlobalExceptionFilter` converts `ApiError`/Nest/Prisma errors into the standard error envelope; 5xx are logged with the request id, never leak internals.
6. `enableShutdownHooks()` closes the database pool and Redis on SIGTERM (in-flight requests finish within `stop_grace_period`).

## 6. Observability

- Structured JSON logs to stdout (pino; nginx `json_combined`), one line per request with `req.id`; headers, cookies, bodies and query strings are **not** logged. Health probes are excluded from request logs.
- `GET /api/v1/health` (liveness) and `GET /api/v1/health/ready` (readiness: database, Redis when configured) drive Docker/compose health checks.
- `X-Request-Id` is echoed on every response so support can correlate a user report with logs.
