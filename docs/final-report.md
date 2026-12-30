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
| 6 — Administration panel | – | ⚫ | |
| 7 — Notifications | – | ⚫ | |
| 8 — Production security | – | ⚫ | |
| 9 — Testing & QA | – | ⚫ | |
| 10 — Deployment & launch preparation | – | ⚫ | |

## 4. Commits per phase

> **Push status (updated per phase):** nothing has been pushed yet. The only available GitHub write
> channel is the account connector, whose write operations wait for an approval in the web UI; the
> request timed out / was declined, so no branch exists on GitHub and `main` is untouched at `7d5cfcc`.
> Local commits on `work/raderah-complete-platform` (from `main`):

| Phase | Local commit | On GitHub |
| --- | --- | --- |
| 0 | `fdf2d30` | ⚫ not pushed |
| 1 | `dce33b0` | ⚫ not pushed |
| 1 — docs (push status) | `315aeed` | ⚫ not pushed |
| 2 | `c966f0d` | ⚫ not pushed |
| 3 | `ece203b` | ⚫ not pushed |
| 4 | `c25d80a` | ⚫ not pushed |
| 5 | *(this commit)* | ⚫ not pushed |

## 5. External dependencies (credentials required before launch)

| Dependency | Used for | Status |
| --- | --- | --- |
| SpotPlayer panel API key (`$API` header) | video licences | 🔴 not available — architecture + mock provider (Phase 3) |
| SMS provider (Kavenegar or compatible) | OTP + notifications | 🔴 not available — console provider only outside production |
| SMTP account | e-mail notifications | 🔴 not available |
| Payment gateway (ZarinPal / IDPay) merchant + eNAMAD | online payments | 🔴 disabled until approval + credentials |
