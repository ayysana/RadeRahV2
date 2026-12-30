# RadeRah V2 — Final report (living document, updated after every phase)

> Status legend: ✅ implemented **and tested** · 🟡 implemented, **not externally verified** · 🔴 blocked by missing external credentials/credentials-dependent · ⚫ not implemented.

## 1. Repository state at the start

- Repository `ayysana/RadeRahV2`, default branch `main` (single commit `7d5cfcc` "Intitial commit").
- Contents: the **approved frontend design** (Vite 6 + React 18 + Tailwind 4 + React Router 6, RTL/Persian)
  with a localStorage mock store (`src/lib/store.tsx`) and an unused Supabase client — no backend, no
  persistence. 52 tracked files including 4 real automotive articles (Markdown + WebP images).
- Three unrouted legacy pages (`Konkur`, `Seminars`, `Articles`) referenced removed symbols and failed
  `tsc` on `main`; they are removed from the working branch and stay recoverable from `main` (`7d5cfcc`).
- The live preview (https://raderah-preview-3i30.zai-ai.site/) is **byte-identical** to this design: its
  stylesheet `index-DoYQ-dDP.css` (sha256 `6d1ff2444fae07d2a2bb28e37b4b4764da2b1a8ad8fcbf5206c07f8197ab0796`)
  is reproduced exactly by the restructured frontend (verified locally; CI runs the build).

## 2. Working branch

`work/raderah-complete-platform` (created from `main`; `main` is never modified or merged into).

## 3. Phase status

| Phase | Commit | Status | Notes |
| --- | --- | --- | --- |
| 0 — Foundation, repository, database, infrastructure | §4 | ✅ | API: 6 suites / 24 tests (unit + integration on PostgreSQL 18.7, incl. migration from an empty DB + drift check). Web: 2 suites / 5 tests, `tsc`, ESLint 0 errors. `npm ci` reproducible. Approved stylesheet **byte-identical** to the live preview (`index-DoYQ-dDP.css`, sha256 `6d1ff244…`). 🟡 Docker images / Compose files: written, YAML-validated, Garage v2.6.0 binary and config verified locally; image builds and `docker compose config` run in CI (no Docker daemon in the development sandbox). |
| 1 — Authentication & identity | §4 | ✅ (local) | **API**: phone-OTP student auth (Persian/Arabic digits → E.164, CSPRNG codes stored only as HMAC, 120 s TTL, single-use, attempt limits, resend cooldown, per-phone/IP quotas on shared Redis), staff e-mail + argon2id + **mandatory TOTP** (RFC 6238, replay protection, single-use tickets, 10 recovery codes, lockout `423`), invitation-only staff provisioning (no default password anywhere; `npm run admin:invite`), sessions (hashed tokens, `HttpOnly`/`SameSite`/`Secure` cookies, listing, per-device revocation), CSRF double-submit bound to the session + origin validation on every mutating request, RBAC guard (secure by default), PII sealed at rest (deterministic AES-256-GCM), audit trail, SMS (Kavenegar) / SMTP adapters, **82 tests / 11 suites** on PostgreSQL 18.7 + Redis. **Web**: approved design wired to the real APIs (`/login`, `/signup` phone OTP, `/staff/login`, `/staff/accept` enrolment with QR, `/profile/complete`), fake demo accounts removed, 16 tests. Approved stylesheet preserved: every rule of `index-DoYQ-dDP.css` is still emitted; 12 utility classes were added for new functional states. Verified in a real browser end-to-end (student + staff journeys). 🟡 Kavenegar and SMTP adapters are real but **not** exercised against live accounts (no credentials); wallet/admin panels remain the approved placeholders until Phases 5/6. 🟡 **Not yet pushed to GitHub** (see §4). |
| 2 — Courses, categories, enrollment, learning | §4 | ✅ (local) | **API**: majors → categories → courses (the approved catalogue moved from the JS bundle into PostgreSQL through 3 versioned migrations + 6 CHECK constraints; drafts hidden until published), enrolment (idempotent, cancel, priced courses `402` until checkout), server-computed progress (credible-position + 90 % rule, permanent completion, enrolment completion), reviews (enrolled students only, one per course, always pending until moderated, ratings from approved rows only), full staff content management (majors/categories/courses/items with atomic item replacement), enrolment/review administration, audit; **14 integration tests**, total **96 API tests / 12 suites** on PostgreSQL 18.7 + Redis. **Web**: the approved pages are wired to the live catalogue (`CatalogProvider`), real enrolment/cancel, course-page reviews from the server, dashboard with real progress and review statuses (incl. delete), admin panel with server-backed users (search, block/unblock), all-status course management (create draft → publish → delete) and the moderation queue (approve, reject with reason); 17 web tests; approved stylesheet preserved (790 preview rules kept, 18 utility classes added, `scripts/css-preserve-check.mjs`); verified in a real browser end-to-end (student + staff). Bugs found while wiring and fixed: PATCH resets of `sortOrder` (zod defaults in partial schemas), `majorId`/`id` in update bodies (500), unreadable sealed PII turning the user list into a 500 (now degrades), review-delete using the wrong id. 🟡 Progress is recorded through the API only for now — the learner UI that reports positions arrives with the SpotPlayer player (Phase 3). Files/articles/messages tabs of the admin panel and the wallet remain local placeholders until Phases 4/5. 🟡 **Not yet pushed to GitHub** (see §4). |
| 3 — SpotPlayer | §4 | 🟡 | **Implemented against the official API** (https://spotplayer.ir/help/api): real panel provider (licence create/edit with `$API`/`$LEVEL` headers, timeouts, error envelopes, sanitized errors) + a clearly fake mock for development/tests (refused in production), one sealed licence per enrolment issued best-effort (SpotPlayer outages never block enrolment; lazy retry + staff retry), revocation only claimed when the panel accepted it, web-player cookie-sync route `/api/v1/spotx` (rate limited, validated hex cookie, HEAD to app.spotplayer.ir), licence administration API, learner page `/…/watch` with the real `app-api.js`, lesson list editor + SpotPlayer ids in the admin panel, presence-based progress heartbeat (60 s gap cap) replacing the old position-only rule; **10 unit + 4 integration tests**, total **111 API tests / 14 suites**; migrations for `spot_licences` and progress counters. **Not verified live** (🔴 no SpotPlayer account/API key): the licence round-trip, the device-block semantics (`device: {p0…p6: 0}`) and the exact CSP needs of the player are implemented from the documentation and must be re-tested with real credentials before launch. 🟡 **Not yet pushed to GitHub** (see §4). |
| 4 — Files, storage, articles | §4 | ✅ (local) | **API**: object-storage port (`StorageService`: S3-compatible driver for production, in-memory driver for dev/tests refused in production; keys, presigned download links), files library (raw-body upload with a 25 MB limit enforced before the body is read, allow-list by extension with server-derived MIME types, content-addressed keys shared by identical uploads, external links, `PUBLIC`/`RESTRICTED` visibility gated by the learner's enrolment, staff-only management with audit), articles CMS (Markdown bodies rendered without raw HTML, drafts invisible, view counting, related-article integrity); **2 migrations** (`files`, `articles` + CHECK constraints, drift 0); the **four real articles of the approved design preserved verbatim** in the reference seed; readiness probe checks the bucket in S3 mode. **Web**: magazine and files pages read from the API (article body fetched on open), admin panel's "فایل‌ها"/"مقالات" tabs do real CRUD incl. browser upload; approved stylesheet preserved (790 rules kept, 37 utility classes added); **+8 tests (119 API / 15 suites, 17 web)**, all passing; verified in a real browser (article list/detail, empty → populated files page through the admin modal). Bugs found and fixed while wiring: deleting one of two identical uploads removed the shared object (regression test added); nginx still capped request bodies at 1 MB although uploads now go browser → API (26 MB allowed on the upload route only); over-limit uploads answered with Express's raw text; an article linked as "related" could be deleted. 🟡 S3 driver verified against a local **Garage** instance only, not the production provider; the nginx change cannot be validated in the development sandbox (no nginx binary) — CI's `docker` job starts the web image and will exercise it once the branch is on GitHub. 🟡 **Not yet pushed to GitHub** (see §4). |
| 5 — Payments, orders, invoices | §4 | 🟡 | **Implemented end-to-end and verified in the browser against a fake gateway**: wallet with an append-only ledger (DB CHECKs, row locks, welcome bonus of ۵۰٬۰۰۰ تومان granted exactly once per account — also for existing accounts), orders with frozen prices and a 30-min TTL, wallet checkout and gateway checkout, **gateway abstraction with two real adapters** (ZarinPal v4: request/StartPay/verify in toman; IDPay v1.1: rial, `X-API-KEY`/`X-SANDBOX`, verify within 10 min) written from the official documentation, callbacks that **verify with the gateway instead of trusting parameters**, exactly-once settlement, a 60-second reconciliation loop, invoices with sequential numbers, staff adjustments and refunds (to wallet / recorded manual), RBAC (`finance.*`) and audit; **1 migration** (5 tables, CHECKs, partial unique index, sequence), drift 0; **+20 tests (137 API / 17 suites, 17 web)**, all passing; `fake` and sandbox refused in production. **Web**: header balance badge, dashboard wallet with real ledger and real top-up (honest sandbox/offline notices replace the approved "demo payment" text), priced courses go to a new checkout page in the approved visual language, result page, printable invoices. 🟡 **No real payment was ever made and none is claimed**: without a merchant account neither gateway was contacted — both adapters are tested against the published contracts only, and ZarinPal's docs page was not readable from this sandbox (its contract was taken from secondary sources and must be re-checked with a sandbox merchant id before launch). Bug found in the browser and fixed: the payment result page re-fetched in a loop. 🟡 **Not yet pushed to GitHub** (see §4). |
| 6 — Administration panel | §4 (`12eeffa`) | ✅ (local) | The admin panel now covers **everything the API offers**, permission-gated per tab (users, courses, files with download visibility + course, articles, reviews, **enrolments** with status changes and manual enrolment, **SpotPlayer licences** with revoke/restore/retry, **finance** with orders, gateway payments incl. "check with gateway", refunds to wallet / manual and wallet adjustments, **settings**, **audit log**). New on the API: typed settings endpoints (`GET /settings`, `GET/PATCH /admin/settings`, validated per key, audited, `SUPER_ADMIN` only for changes, keys created at boot), `/admin/stats` aggregates, learner names on finance lists, staff-only file detail with the external link. The overview's demo "messages" box was replaced by real pending payments/reviews; the "پیام‌ها" tab remains the honest local placeholder until Phase 7. **+3 tests (140 API / 17 suites)**; CSS check 790 preserved / 66 added; verified in a real browser (ADMIN role: reads work, a settings write is refused with `403` and shown honestly). Bugs found in the browser and fixed: external files had no download link on the public page; the file modal could not edit linked files; two approved utility classes had been dropped from the build. 🟡 No new migration. 🟡 **Not yet pushed to GitHub** (see §4). |
| 7 — Notifications | §4 (`a0a3e56`) | ✅ (local) | **API**: `notifications` module — in-app notifications produced by real events (welcome bonus, verified top-up, delivered order, refund, review decision, staff broadcast; each exactly once per event), per-user list / unread badge / mark-read (owner-only), **e-mail with an honest delivery log**: one row per attempt, `SENT` only when the provider confirmed, bounded retries (3 × every 5 min), masked addresses, background sends that never block a payment; staff broadcast to all active students or one course's learners (validated in-app links only, audited); the public "ارتباط با ما" form now lands in a real staff inbox (sealed contact data, per-IP rate limit, audited triage). **1 migration** (`notifications`, `mail_logs`, `contact_messages` + CHECKs), drift 0; **+8 tests (148 API / 18 suites)**, all passing. **Web**: bell + unread badge in the header (desktop and mobile), `/notifications` page, contact form wired to the API with server errors (rate-limit message shown), admin "پیام‌ها" is the real inbox and a new "اطلاعیه‌ها" tab has the broadcast form, the recent list and the mail log; the overview shows unread messages / failed mail. The last local placeholders of the admin panel are gone; CSS check 790 preview rules preserved / 82 added. Verified in a real browser (broadcast → badge → open → read; contact → inbox → read). 🟡 SMTP remains unexercised (no account) — the mail path is proven with the console provider and scripted failures only. 🟡 **Not yet pushed to GitHub** (see §4). |
| 8 — Production security | §4 (`05e1657`) | ✅ (local) | **Independent security review** of the whole implementation (three read-only passes over auth/payments/learning + dependency audit + CI/scripts), every finding reproduced against the code before fixing. Fixed: a **High** in payments (a refunded gateway-paid order could be re-delivered by a payment status read — money back *and* access restored), payments closed too early by the reconciler while the learner was still on the bank page, second verified payments banked without credit, staff roles reading/triggering other users' payments, staff login account oracle, OTP quota burnable by strangers, `javascript:` URLs reachable from staff content, recovery codes as bare SHA-256, peer MFA reset by an ADMIN, PII persisting in `localStorage` after logout, SMTP without forced TLS, HSTS missing on assets, domain-wide cookies (now `__Host-`), mail retries without a lease, and the ledger now append-only at the DB level. **Dependencies:** critical `fast-xml-parser` (AWS S3 SDK) fixed by upgrading to 3.1199.0 (re-verified against Garage with a new smoke script); Vite and React Router upgraded to patched versions (browser smoke of every route); CI actions pinned to SHAs + Dependabot. **+16 tests (164 API / 20 suites, 20 web)**, all passing; `npm audit` 0 critical / 0 reachable high. 🟡 Accepted and documented: `effect`/`mysql2` via Prisma (unreachable, needs the Prisma 8 upgrade), SpotPlayer script without SRI (vendor decision), nginx/compose hardening validated only by CI once on GitHub. **1 migration** (`revokeReason`, ledger trigger). 🟡 **Not yet pushed to GitHub** (see §4). |
| 9 — Testing & QA | §4 (`e8c9df0`) | ✅ (local) | **Playwright end-to-end suite** against the production build and the real API on a dedicated database: student OTP sign-up → welcome bonus → notifications → wallet purchase with lesson access → review for moderation → gateway top-up through the fake bank page (callback → verification → settlement → invoice → notification) → contact form; staff invitation → password → TOTP enrolment (codes computed from the secret the page shows) → admin moderation → inbox triage → broadcast → the learner sees both → approved review published → staff TOTP sign-in with a wrong code refused. **10 journeys, all passing (~33 s; three consecutive full reruns after two harness determinism fixes — leftover rate-limit windows in Redis and the shell's render-blocking Google Fonts request — documented in `testing.md`)**; every one asserts no page errors and no script-scheme links. CI gained an `e2e` job, and the workflow file itself was found to be invalid (no top-level `jobs:` key — GitHub would have rejected it, so CI had never been able to run): fixed and validated (8 jobs). Totals now **164 API / 20 suites, 20 web / 5 suites, 10 E2E**. 🟡 CI and the E2E job run for the first time once the branch is on GitHub. 🟡 **Not yet pushed to GitHub** (see §4). |
| 10 — Deployment & launch preparation | §4 (`0ddc8a5`) | ✅ (local) · 🟡 never run on a real host | All nine documents finalized (`architecture`, `database`, `api`, `security`, `deployment`, `backup-and-recovery`, `environment-variables`, `testing`, this report); deploy/rollback/backup/restore/smoke scripts reviewed line by line and hardened: **env files are parsed, never `source`d** (the old loader executed the file and mis-read every inline-commented value — the template's `RR_TLS_ENABLED=true  # …` would have failed deploy with a misleading HTTPS error), backups are written under a `.partial` name until `pg_dump` succeeded and the archive's table of contents parsed, the object-store archive is a consistent copy (Garage stopped, restarted by an EXIT trap), `GIT_SHA` is really injected (`APP_VERSION` + image label), `deploy.sh` runs a storage smoke after every deploy. **Two production-blocking findings fixed:** (1) the template's `S3_ENDPOINT=http://garage:3900` was refused by the API's own production rule (`https://` required) and (2) presigned download links were signed for the private address browsers cannot reach — now signed for `S3_PUBLIC_ENDPOINT` (`https://files.<domain>`) and proxied by nginx with `Host` preserved; the `S3_*` duplicates in `.env.prod.example` removed; `certbot` requests both names. **Proven with real binaries locally** (images pulled from the registry, no docker): nginx 1.30.9 `nginx -t` passes on both templates; nginx + Garage 2.6.0 + the smoke script fetch an object through the TLS proxy by a public-host link (`HTTP 200, attachment`). **+5 tests** (3 env-loader, 3 presign, 2 production-storage rules → API 167 / 21 suites, web 23 / 6). 🟡 The scripts and the production stack have never run on a real server (no docker in this environment): first execution at deployment; CI will run `nginx -t`, compose validation and the E2E job for the first time once on GitHub. 🟡 **Not yet pushed to GitHub** (see §4). |

## 4. Commits per phase

> **Publish status (2026-12-30):** ✅ the branch is on GitHub. This sandbox has no GitHub credentials of its
> own (the connector's approval prompt timed out twice), so the branch was pushed by the repository owner from
> the delivered `git bundle`. Verified afterwards with `git ls-remote`: `refs/heads/work/raderah-complete-platform`
> is at `2bf4d54…` and `main` is still `7d5cfcc…` (never touched). The first GitHub Actions run on it
> (`52701889435`) is recorded in §4.1; the fixes for its two failing jobs are committed locally below and
> wait for the next push.

| Phase | Commit | On GitHub |
| --- | --- | --- |
| 0 — Foundation | `fdf2d30` | ✅ published |
| 1 — Authentication | `dce33b0` | ✅ published |
| 1 — docs (push status) | `315aeed` | ✅ published |
| 2 — Courses, learning, reviews | `c966f0d` | ✅ published |
| 3 — SpotPlayer | `ece203b` | ✅ published |
| 4 — Files, storage, articles | `c25d80a` | ✅ published |
| 5 — Payments, wallet | `1ba7ad5` | ✅ published |
| 6 — Admin panel | `12eeffa` | ✅ published |
| 7 — Notifications | `a0a3e56` | ✅ published |
| 8 — Security review | `05e1657` | ✅ published |
| 9 — E2E + CI repair | `e8c9df0` | ✅ published |
| 10 — Deployment preparation | `0ddc8a5` | ✅ published |
| 10 — docs (push status) | `887c6a1` | ✅ published |
| CI fix — `prisma generate` needs no `DATABASE_URL` | `f6645c5` | ✅ published |
| CI fix — certbot e-mail is not a required compose variable | `de6474c` | ✅ published |
| Lockfile sync | `ea87f32` | ✅ published |
| CI fix — API runtime image lacked the built shared package | `2bf4d54` | ✅ published (branch tip) |
| CI fix — Garage started from a step with a CI-only config | `996d50a` | ⚫ awaiting push |
| CI fix — web image checks on fresh loopback ports, with diagnostics | `b8cb6e3` | ⚫ awaiting push |
| 10 — docs (CI results) | *(this commit)* | ⚫ awaiting push |

### 4.1 GitHub Actions — run [`52701889435`](https://github.com/ayysana/RadeRahV2/actions/runs/52701889435) on `2bf4d54`

Read from the public job pages of the run (step names and conclusions); the logs themselves are not
downloadable without a login.

| Job | Result | Notes |
| --- | --- | --- |
| `lockfile` | ✅ | `npm install --package-lock-only` changed nothing: no bot commit, branch tip unchanged. |
| `static` | ✅ | lint, `typecheck:all`, `format:check`. |
| `build` | ✅ | shared build → `db:generate` (the fix in `f6645c5` confirmed: no `DATABASE_URL` here) → API build → Prisma client in `dist` → SPA build and shell checks. |
| `e2e` | ✅ | 10 Playwright journeys passed on a GitHub runner against the production build and the real API. |
| `web-tests` | ✅ | 23 tests with coverage. |
| `audit` | ✅ | `continue-on-error`; summary + artifact. |
| `api-tests` | 🔴 | "Initialize containers": `invalid mount config for type "bind": bind source path does not exist: …/infra/garage/garage.toml` — `services:` start before the checkout, so a service can never bind-mount a repository file. Every later step skipped. Fixed in `996d50a` (Garage started by a step with `infra/garage/garage.ci.toml`, health wait, plus a storage smoke). |
| `docker` | 🔴 | Steps 1–7 green (three images built; API image non-root and refuses invalid configuration — confirming `2bf4d54`; plain-HTTP web check). Step 8, the TLS check, failed with `curl: (35) … SSL_ERROR_SYSCALL in connection to 127.0.0.1:8443`: a connection to a fixed host port answered and closed during the TLS handshake by a foreign listener on the shared runner image, not by nginx. Step 9 skipped. Fixed in `b8cb6e3` (`scripts/ci/web-image-checks.sh`: fresh free loopback port per check, certificate trusted instead of `-k`, both names, HSTS, redirects, files. proxy; container state + logs + host listeners printed on failure). |

🟡 The two fixes are verified locally as far as this environment allows (real Garage 2.6.0 with the CI
config and credentials; real nginx 1.30.9 on both templates with the new assertions) but **not** with Docker
(none here): their first real run is the next CI run, which must be read the same way before anything here is
called green.

### 4.2 The repository-wide failure (December 30) — root causes and fixes

After the branch was merged into `main` (`c2ce356`) and the three Dependabot *action* PRs were merged
(`283484d`, `9382fbb`), **every** run — pushes to `main` and all four open npm Dependabot PRs
(`#4`–`#8`) — failed in `api-tests` and `docker` while `lockfile`, `static`, `build`, `e2e`,
`web-tests` and `audit` stayed green. Read job-by-job from the public job pages (per-step
`data-conclusion`; raw logs need a login). Not causes: the action pins (all three v7 SHAs resolve to
valid upstream tags — they are adopted in `df523f3` anyway) and Compose (both files validate on
Compose v2.29.7–v2.39.4).

| # | Root cause | Where it failed | Fix |
| --- | --- | --- | --- |
| A | `--health-cmd "/garage status"` runs through `/bin/sh` — the Garage image is a single static binary with **no shell at all**. The health check could never execute: exactly 5 s start-period + 30 × 2 s retries = **67 s to "unhealthy"**, on every run of every branch. | `api-tests` → "Start Garage …" (~67 s, constant), then all following steps skipped (migrate, drift check, 167 tests, storage smoke, both seeds) | `29f8bda`: no `--health-*` flags; readiness polled with `docker exec garage /garage status` (exec form runs the binary directly and inherits the env). A dead container fails fast with its state; failures print `::error` + state + logs. Verified with the real garage 2.6.0 binary + `infra/garage/garage.ci.toml`: healthy ~2 s, default key/bucket created, storage smoke passes end-to-end. |
| B | `read -r code location < <(curl … -w '…')` — curl's `-w` output has **no trailing newline**, so `read` returns 1 at EOF; under `set -euo pipefail` the script **exited 1 with no message at all**. On a warm runner every real assertion passes within ~1 s, then the script dies at that line — matching the observed 1–2 s failure, the bare "Process completed with exit code 1" annotation, and 100 % determinism. Reproduced locally against the real nginx binary. | `docker` → "Web image — production TLS template …" (1–2 s), then the compose step skipped | `c84a2df`: capture with command substitution instead of `read`; openssl's stderr kept and its output files verified (a broken openssl no longer dies as a confusing `chmod` glob error); `nginx -t` output always printed; `die()` emits a `::error` annotation; cert dir 755; two back-to-back `free_port` calls can no longer return the same port. Verified end-to-end locally with the real nginx 1.30.9 from the image, both templates, certificate trusted via `--cacert` (never `-k`): `http` OK and `tls` OK, three consecutive runs. |
| C | react and react-dom bumped **separately** by Dependabot PRs `#5`/`#8`: `@types/react-dom@19` requires `@types/react@^19` as a peer while the tree still pins `@types/react@18` (and vice versa) → `npm ci` fails everywhere with **ERESOLVE** (reproduced locally in both PRs' worktrees). | `#5`/`#8`: `npm ci` fails in 5 jobs; the docker job fails at "Build API runtime image" (same conflict inside the build) | `40b1bf6`: all four move in lockstep — react 19.3.1, react-dom 19.3.1, `@types/react` 19.3.4, `@types/react-dom` 19.3.0. |
| D | (adopted, not broken) dotenv 18.0.10, globals 17.15.1 and the minor-and-patch group install cleanly — their PRs only failed through A and B. | `#6`, `#7`, `#4` | `fa526f2` adopts them so the four PRs can be closed once `main` contains this. |

Local verification of everything the failing jobs run (PostgreSQL 17 + Redis 7 + Garage 2.6.0 real
binaries, real nginx 1.30.9, no Docker available here): `npm ci` clean with zero lockfile drift ·
23/23 web tests · `typecheck:all` · lint · `format:check` · production build · **167/167 API tests**
· migration drift check ("No difference detected") · storage smoke against real Garage (put → get →
signed link → delete → bucket check) · development seed idempotent (exactly one student) · production
seed creates **0 accounts** · **10/10 E2E journeys on React 19** · web-image-checks `http` + `tls` ·
compose dev+prod on v2.29.7–v2.39.4.

### 4.3 The one remaining red after the merge — api-tests "Unit + integration tests"

Runs [`52744682156`](https://github.com/ayysana/RadeRahV2/actions/runs/52744682156) (work branch,
`343e770`) and [`52744638105`](https://github.com/ayysana/RadeRahV2/actions/runs/52744638105)
(main merge, `b5ce04c`): **7 of 8 jobs green** — Garage starts and answers in 3 s (was the constant
67 s failure), the TLS template check and the compose validation pass, e2e, web-tests, build,
static, lockfile, audit all green. One step failed: `api-tests` → "Unit + integration tests
(coverage)" after 26 s.

Root cause: that step had **never executed on GitHub before** (every earlier run was skipped
behind the Garage failure). Jest runs two parallel workers in CI (`maxWorkers: 2`), and every
suite gives itself a clean database by truncating *every* table
(`test/app.helper.ts` → `createTestAppWithDb`). Sequentially that is safe; in parallel, one
worker's truncate/reseed races against the other's inserts — reproduced locally with the exact CI
invocation: 6 suites / 53 tests failed with `Unique constraint failed (articles_pkey,
categories_pkey)` and PostgreSQL `deadlock detected (40P01)`, plus one rate-limit test polluted
by another worker's Redis counters. (Local runs had always been single-worker — `--runInBand`, or
`50%` of this machine's cores — and the step had simply never run on GitHub.)

Fix: `apps/api/test/worker-isolation.ts` (jest `setupFiles`, runs in every worker before its first
test file): each worker gets its own PostgreSQL database `<template>_w<workerId>` cloned from the
already-migrated template named by `DATABASE_URL` (recreated when its migration history no longer
matches the template's), and its own Redis logical database (index 2/3/…, flushed before each test
file); `DATABASE_URL`/`REDIS_URL` are rewritten in that worker's environment only. Suites within a
worker still run sequentially, so the per-suite truncate stays correct. Nothing about the tests
themselves changed — still the real application graph against real PostgreSQL, real Redis and
(via the storage smoke) the real Garage. Outside jest or with a non-PostgreSQL URL nothing is
rewritten.

Verified locally against CI's exact service versions (PostgreSQL 18.7, Redis 7.4.12, Garage 2.6.0):
`CI=true npm test -w @raderah/api -- --coverage` — the exact CI invocation with 2 parallel workers
— **167/167 tests, four consecutive runs**; `raderah_test_w1`/`_w2` appear in the cluster as
expected; and the whole api-tests chain re-validated on PG 18: migrate ✓, drift "No difference
detected" ✓, storage smoke against real Garage ✓ (put → get → signed link → delete → bucket
check), development seed idempotent (exactly one student after double-seed) ✓, production seed
creates **0 accounts** ✓. E2E 10/10 on PG 18 + Redis 7.4, web tests 23/23, typecheck, lint,
format, web + API production builds — all green.

### Publishing the remaining commits

`raderah-work-branch-ci-fixes.bundle` (delivered with this report) carries the whole branch, tip
`*(this commit)*`, on top of what is already on GitHub. In a clone of the repository:

```bash
git fetch /path/to/raderah-work-branch-ci-fixes.bundle work/raderah-complete-platform
git checkout work/raderah-complete-platform 2>/dev/null || git checkout -b work/raderah-complete-platform FETCH_HEAD
git merge --ff-only FETCH_HEAD                            # fast-forward; never rebase or force
git push origin work/raderah-complete-platform           # never merge into main; CI runs on the push
```

Once that run is green, merge the branch into `main` as before, and the four open Dependabot PRs
resolve themselves: `#5`/`#8` are superseded by `40b1bf6` (Dependabot closes them when `main`
contains the same versions), `#6`/`#7`/`#4` by `fa526f2` — or close them manually with a reference
to those commits.

## 5. External dependencies (credentials required before launch)

| Dependency | Used for | Status |
| --- | --- | --- |
| SpotPlayer panel API key (`$API` header) | video licences | 🔴 not available — architecture + mock provider (Phase 3) |
| SMS provider (Kavenegar or compatible) | OTP + notifications | 🔴 not available — console provider only outside production |
| SMTP account | e-mail notifications (TLS mandatory) | 🔴 not available |
| Payment gateway (ZarinPal / IDPay) merchant + eNAMAD | online payments | 🔴 disabled until approval + credentials |
