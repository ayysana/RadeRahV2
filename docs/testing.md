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

## Phase 2 — catalog, learning and reviews

| Area | Tests | Type |
| --- | --- | --- |
| Public catalog (reference seed visible, drafts hidden until published, search, aggregates, `publishedAt`) · enrolment (idempotent, cancel, re-join, `401`/`403`/`404`/`402`) · progress rules (clamp, credibility, 90 % completion, enrolment completion, guards) · reviews (enrolled only, one per student, always pending until moderated, ratings from approved rows, RBAC on moderation, rejection needs a reason) · DB CHECK constraints reject invalid rows · staff content management (majors/categories/courses/items incl. atomic replace, delete rules, update schemas without defaults, keys ignored on update) · admin enrolments | `apps/api/src/learning/learning.integration.test.ts` (14) | integration (HTTP + PostgreSQL + Redis) |
| Unreadable sealed phone/e-mail does not break the user list · typed `FieldCipherError` | `auth/staff-auth.integration.test.ts`, `crypto/field-cipher.test.ts` | integration / unit |
| Web: paged request helper (`apiPaged`: items + meta, fallback meta, error envelopes) · principal → local record mapping | `src/lib/api.test.ts`, `src/lib/store.test.ts` (17) | unit (Vitest) |
| Design preservation: every rule of the approved preview stylesheet is still emitted by the production build (`node scripts/css-preserve-check.mjs /tmp/preview.css`) | `scripts/css-preserve-check.mjs` | build check |

Run locally in this environment: API **96 tests / 12 suites**, web **17 tests / 4 suites**, all passing
(PostgreSQL 18.7, Redis 7.4.12). CSS check: 790 preview rules preserved, 18 added utility classes.

Browser end-to-end (headless Chromium, dev stack, console SMS): anonymous course page → enrol button redirects to
signup; Persian-digit OTP → profile → enrol from the course page (toast, "ثبت‌نام شدی", cancel link, review form) →
submit a review (pending) → dashboard "نظرات من" (status badge, delete) → staff invitation → password + TOTP
enrolment → `/admin`: overview counts from the server, users table (search/role filter, unreadable sealed rows
shown as "—"), courses (create draft → not in public catalog → publish → appears → delete), review queue
(approve → appears on the public page with updated rating; reject with reason). Enrolment cancel and course
deletion verified in both directions. Zero page errors. (Scripted with Playwright in Phase 9.)

## Phase 3 — SpotPlayer, licences and lessons

| Area | Tests | Type |
| --- | --- | --- |
| Panel provider contract (method/path, `$API`/`$LEVEL` headers, body shape, test flag, `ex.msg` errors, unexpected responses, network failure, timeout, device edit, invalid ids) · mock provider behaviour (fake ids, recorded calls, one-shot failure) · provider selection · cookie sync (HEAD + forwarded `X`, missing cookie → null, mock never calls out) | `apps/api/src/spotplayer/spotplayer.test.ts` (10) | unit |
| Licence issued on enrolment with SpotPlayer course/watermark/device counters, key sealed and revealed to owner only (401/403/404) · SpotPlayer failure keeps the enrolment, lazy retry back-off, staff retry, editors blocked, admin list without keys · cancel blocks at SpotPlayer (all devices 0), re-activation restores, failed remote block reported honestly · manual enrolment and staff cancel · suspension blocks licences · `/spotx` (valid cookie skip, malformed cookie, mock 503, rate limit + Retry-After) | `apps/api/src/spotplayer/spotplayer.integration.test.ts` (4) | integration |
| Presence-based progress (gap cap 60 s + 15 s grace, claim capped, clamped, 90 %, permanent, untimed items complete on open) | `learning.integration.test.ts` | integration |
| Production refuses the mock provider / missing key / http origin / test mode | `config/env.test.ts` | unit |

Run locally in this environment: API **111 tests / 14 suites**, web **17 tests / 4 suites**, all passing
(PostgreSQL 18.7, Redis 7.4.12). CSS check: 790 preview rules preserved, 28 utility classes added.

Browser (headless Chromium, dev stack, **mock** SpotPlayer provider): staff opens the course's lesson
editor from the admin panel, links the course to a SpotPlayer course id, attaches a video id to a lesson
and saves; the learner page (`/#/courses/<major>/<cat>/<course>/watch`) lists lessons, reports a licence
as `ACTIVE`, loads the real `app-api.js` from app.spotplayer.ir which calls our `/api/v1/spotx` (HEAD) →
the mock answers `503` and the page shows an honest "پخش این درس ممکن نشد" state after a 15 s timeout.
The real stream could **not** be exercised (no SpotPlayer account): 🟡.

## Phase 4 — files library, storage and articles CMS

| Area | Tests | Type |
| --- | --- | --- |
| The four real articles: public list in approved order without bodies, detail with body + view count, drafts invisible to the public and readable by staff, duplicate id `409`, publish sets `publishedAt`, `relatedId` must exist, an article referenced by another cannot be deleted (`409`), validation (short body, bad slug), students blocked | `apps/api/src/library/library.integration.test.ts` — articles (2) | integration |
| Upload through the raw-body route (memory driver) → list → stream back byte-identical with attachment headers; unsupported extension `415`; empty body `400`; internal fields absent from the API | idem — files (5) | integration |
| Bodies over `UPLOAD_MAX_MB` → `413` with the Persian envelope, nothing stored | idem | integration |
| Identical uploads share one content-addressed object that survives deleting one row, and goes with the last row | idem | integration |
| External link files (`javascript:` → `400`), `302` to the stored URL, rename, delete → `404`; students `403` | idem | integration |
| Restricted files: `400` without a course, anonymous / other student / staff `403`, enrolled student `200` | idem | integration |
| Production refuses the memory driver or incomplete S3 settings | `config/env.test.ts` | unit |
| Markdown → React rendering never emits raw HTML | `src/lib/md.test.ts` | unit |

Run locally in this environment: API **119 tests / 15 suites**, web **17 tests / 4 suites**, all passing
(PostgreSQL 18.7, Redis 7.4.12). CSS check: 790 preview rules preserved, 37 utility classes added.

The S3 driver was exercised separately against a local **Garage v2.6.0** instance (same image and config as
`infra/garage/`): `put` / `head` / `get` / presigned download / `delete` all succeeded once
`S3_REGION` matched the Garage region (`raderah`) — a mismatch is answered as a region-scope error. 🟡 The
production provider has not been tested.

Browser (headless Chromium, dev stack): the magazine lists the four real articles from the API; opening one
fetches `GET /api/v1/articles/:id` and renders the approved layout (7 headings, 24 paragraphs); the files
page shows its empty state and, after a staff member adds an external file in the admin panel's "فایل‌ها"
tab, shows that file publicly; the modal's own validation blocks a file without upload or link.

## Phase 5 — wallet, orders, payments and invoices

| Area | Tests | Type |
| --- | --- | --- |
| ZarinPal v4 contract (request URL/body in toman with `currency`, StartPay URL, `ex`-shaped errors, never opening without code 100 + authority; verify body with **our** amount, 100 → PAID, 101 → ALREADY_VERIFIED, other codes → UNPAID, 5xx/network → ERROR; merchant id never in errors) · IDPay v1.1 contract (rial ×10, `X-API-KEY`, `X-SANDBOX` only in sandbox, error body, verify statuses 100/101/200/10/7/4xx/5xx) · fake gateway behaviour · `toIranMobile` | `apps/api/src/billing/gateways.test.ts` (8) | unit |
| Welcome bonus once per account (eagerly at sign-up and lazily), setting at grant time, staff have no wallet · staff adjust with reason, no overdraft, editors blocked, non-students 404 | `billing.integration.test.ts` — wallet (2) | integration |
| Public config; min/max from settings; only the active gateway; a callback that merely says `Status=OK` leaves the payment `FAILED` and the wallet untouched; a real settlement credits once, issues an invoice, and a repeated callback changes nothing; foreign/unknown callbacks → error page; IDPay callback shape (GET and POST) | idem — gateway payments (4) | integration |
| Gateway refusal → `503` + `FAILED` row; an inconclusive verify keeps the payment open and nothing is charged; reconciliation credits within its window only, is idempotent under a duplicate verdict, and closes expired orders | idem | integration |
| Basket with frozen prices (later price changes ignored, same basket reused), `402` figures for insufficient balance, ownership (`404`), wallet payment → enrolment with source `PAYMENT` + invoice + one debit, idempotent second pay, purchased enrolments are not self-cancellable; gateway order payment ignores a client amount and re-opens a cancelled order when the money arrives; staff refund to wallet / manual refund (recorded only) end the purchase's access; RBAC | idem — orders (3) | integration |
| Production refuses fake/sandbox gateways and gateways without credentials or with http origins | `config/env.test.ts` | unit |

Run locally in this environment: API **137 tests / 17 suites**, web **17 tests / 4 suites**, all passing
(PostgreSQL 18.7, Redis 7.4.12). CSS check: 790 preview rules preserved, 51 utility classes added.

Browser (headless Chromium, dev stack with the **fake** gateway, clearly labelled): the header badge and the dashboard's wallet
tab show the welcome bonus (۵۰٬۰۰۰) and the ledger; "شارژ از درگاه بانکی" opens the modal (sandbox notice), the payment lands
on the fake "bank page", and paying returns to `/#/pay/result` with "پرداختت تأیید شد" and the credited amount (cancel →
"پرداخت کامل نشد"); a priced course shows its fee and "پرداخت و ثبت‌نام" → `/#/checkout` shows fee/balance/total and pays
from the wallet (→ lesson page) or online (fake bank → result page); invoices list two sequential numbers with a printable
detail; the course is active afterwards. Bug found in the browser and fixed: the result page re-fetched in a loop
(store callbacks changed identity every render — ~12 000 wallet requests in one session); now three requests per visit.

## Phase 6 — administration panel

| Area | Tests | Type |
| --- | --- | --- |
| Settings boot (every registered key inserted once at boot), idempotent `ensureDefaults`, public values only for `isPublic` keys and defaults for missing rows | `settings.integration.test.ts` | integration |
| Settings API: public values; admin list with defaults, groups and editor kinds; invalid values / negative numbers / unknown keys → `400`; editors and `ADMIN` → `403` on write; `SUPER_ADMIN` update applies at once (public payment config reflects it) and writes an audit row naming the actor | `settings.integration.test.ts` (HTTP) | integration |
| Admin lists carry the learner's name (never the gateway authority); `/admin/stats` counts real rows incl. revenue and wallet balances without personal data; editors are refused | `billing.integration.test.ts` — administration | integration |
| Staff-only file detail with the external link (anonymous `401`, student `403`, editor `200`, `404`) and the public DTO without it | `library.integration.test.ts` | integration |

Run locally in this environment: API **140 tests / 17 suites**, web **17 tests / 4 suites**, all passing.

## Phase 7 — notifications, mail log and contact inbox

| Area | Tests | Type |
| --- | --- | --- |
| Welcome-bonus notification once (sign-up, re-open, explicit grant) · per-user lists · unread badge · mark-read is owner-only and idempotent · read-all · anonymous `401` · malformed query `400` | `apps/api/src/notifications/notifications.integration.test.ts` (8) | integration (HTTP + PostgreSQL + Redis) |
| Event hooks: verified fake-gateway top-up → `PAYMENT_PAID` (a repeated check announces nothing), wallet purchase → `ORDER_DELIVERED` once (also through the reconciliation repair and `deliverPending`), refund → `REFUND` (method, no staff note leaked), review approve/reject → `REVIEW_DECIDED` with the reason; failed/cancelled payments announce nothing; a learner without an e-mail address gets rows but no mail | idem | integration |
| Mail log: FAILED stored honestly (`error`, no `sentAt`), not retried before due, retried after backdating (throwing provider logged the same way), SENT only after the provider confirmed, SENT rows never retried, exhausted rows stay FAILED; admin list masked, RBAC (`EDITOR` `403`, student `403`, anonymous `401`) | idem | integration |
| Broadcast: every ACTIVE student (suspended excluded), one course's learners, audited with recipient count, background e-mail only to users with an address (each attempt logged), validation (missing `courseId`, external link, short text, bad audience), RBAC | idem | integration |
| Contact: public submit → sealed at rest (e-mail lower-cased, phone → E.164), per-IP rate limit (`429` + `Retry-After` seconds), validation, staff inbox incl. `EDITOR`, audited status changes, `404` / `400` | idem | integration |

Run locally in this environment at the end of Phase 7: API **148 tests / 18 suites**, web **17 tests / 4 suites**.

## Phase 8 — security review regressions

Every finding of the review (`docs/security.md`, Phase 8) has a test that failed before the fix and passes after it.

| Area | Tests | Type |
| --- | --- | --- |
| Refunded gateway-paid order is not re-opened by a payment read/check/repair · unpaid payments stay open until their window closes; late and post-cancel payments settle; stale payments are closed · a second verified payment returns to the wallet with an invoice and a notice; re-initiation reuses the open payment · wallet cap refused before money moves · editors cannot read/check payments or invoices · the ledger refuses `UPDATE`/`DELETE` at the database level | `billing.integration.test.ts` (+6), `gateways.test.ts` (IDPay amount) | integration |
| Staff login reveals nothing to strangers (generic `401` for unknown/suspended/locked; `423`/`403` only with the right password) · random codes cannot burn a phone's verify quota · recovery codes are keyed hashes · an `ADMIN` cannot reset a peer's MFA (only an `EDITOR`'s) | `auth.integration.test.ts`, `staff-auth.integration.test.ts` | integration |
| Cookie names: production `__Host-`, both names read; exact Origin exemption prefix · audit sanitizer masks recursively · production refuses `COOKIE_DOMAIN` · broadcast mail rows are durable; a retry claims its rows (no double send) | `auth/cookie-names.test.ts`, `audit/audit.sanitize.test.ts`, `config/env.test.ts`, `notifications.integration.test.ts` | unit / integration |
| Review needs a live enrolment and a visible course; hidden courses have no public reviews · staff links must be `http(s)` (courses, lessons) · file update keeps the `http(s)` rule and uploaded files keep their metadata · re-enrolling restores a self-cancelled licence but never a staff-revoked one | `learning.integration.test.ts`, `library.integration.test.ts`, `spotplayer.integration.test.ts` | integration |
| Web: `safeUrl` (schemes, protocol-relative and backslash hosts) · the CSRF cookie is read under either name | `src/lib/safeUrl.test.ts`, `src/lib/api.test.ts` | unit (Vitest) |
| Storage driver against a real S3 endpoint (put, byte-identical get, signed link, delete, bucket check) — used to re-verify the upgraded AWS SDK against Garage | `scripts/storage-smoke.mjs` | smoke |

Run locally in this environment: API **164 tests / 20 suites**, web **20 tests / 5 suites**, all passing (`npm audit`: 0 critical, 0 high reachable).

## Phase 9 — end-to-end (Playwright)

Real Chromium against the **production web build** (Vite preview of `dist/`, proxying `/api` like nginx) and the **real API**
on a dedicated database with development providers: console SMS/mail, fake gateway, in-memory storage, SpotPlayer mock. The
OTP codes and the invitation link are read from what the console providers print — nothing inside the application is replaced.

`e2e/global-setup.ts` creates `raderah_e2e` if needed, runs `prisma migrate deploy`, truncates every table, seeds the reference
content, prices one course within reach of the welcome bonus, creates the **first staff invitation** with the real CLI, starts the
API and waits for its health check. `global-teardown.ts` stops the API. Sessions are saved between journeys
(`storageState`) so later tests do not repeat the OTP round-trip.

Two determinism rules of the harness, both found by rerunning the suite:

- **Earlier runs must not block the next one.** The setup deletes the API's rate-limit windows in Redis (the rate limiter
  namespaces them `raderah:rl:*`; `RATE_LIMIT_KEY_PREFIX` is exported from `apps/api/src/ratelimit` and imported from the
  compiled module, so the harness cannot drift from the API). Without this the fifth sign-up of the day hit the per-phone
  OTP quota (`429`, "۲۴۴۶ ثانیه") and every later journey failed. Nothing else in that database is touched.
- **No third-party CDN in the `load` event.** The approved shell loads Google Fonts through a render-blocking stylesheet;
  when that request stalls, `load` never fires and `page.goto` times out before anything is asserted. The fixture in
  `e2e/fixtures.ts` answers `fonts.googleapis.com` / `fonts.gstatic.com` with an empty stylesheet (system font fallback;
  the bundle, the API and every assertion are unchanged). `index.html` itself is untouched.
- Admin navigation buttons grow a pending badge once the overview loads («نظرات» becomes «نظرات ۱»), so the journeys
  anchor the tab name (`/^نظرات/`) instead of matching any button that contains the word.

| Journey | What it proves | File |
| --- | --- | --- |
| Student sign-up | home → «شروع رایگان» → phone → OTP from the console provider → name → dashboard; welcome bonus `۵۰٬۰۰۰`; header bell `۱ اعلان خوانده‌نشده` → notifications page → opening the announcement marks it read | `e2e/01-student.spec.ts` |
| Wallet purchase | course page «پرداخت و ثبت‌نام» → checkout «پرداخت با کیف پول» → lesson page reachable → balance `۳۰٬۰۰۰` → review form → "pending until staff approve" | idem |
| Gateway top-up | dashboard «شارژ کیف پول» → fake bank page says it is a test gateway → «پرداخت موفق» → result page «پرداختت تأیید شد» → balance, invoice «افزایش اعتبار کیف پول», notification | idem |
| Contact form | public form → «پیام رسید» | idem |
| Anonymous | protected pages redirect to sign-in (`/dashboard` → `/login`, `/admin` → `/staff/login`) | idem |
| Staff enrolment | invitation link → password → secret shown on the page → TOTP → recovery codes (shown once, "ورود به پنل" stays disabled until they are acknowledged) → admin panel | `e2e/02-staff.spec.ts` |
| Administration | reviews tab approves the learner's review → inbox shows the contact message, "خواندم" then "بایگانی" → broadcast to all students "ثبت شد برای ۱ نفر" | idem |
| Learner sees it | notifications page shows the broadcast and "نظر شما تأیید شد"; the approved review is published on the course page | idem |
| Staff sign-in | wrong TOTP refused; the next time step's code opens the panel | idem |
| Educational packages | `/#/learn/files` lists the four real packages; each «دانلود» click is a real browser download whose bytes hash to the registered sha256; the category filter narrows to the same four | `e2e/03-content.spec.ts` (content update 2026-12-31) |
| «به‌زودی» content | `/auto`: nine topics each «زمان‌بندی شروع: به‌زودی»; `/seminars` («معرفی رشته‌ها») «به‌زودی»; «سایر حوزه‌های مرتبط» under برق and کامپیوتر; the course page shows the instructor/organisation facts and the «به‌زودی» placeholders, never "free" | idem |
| Support e-mail | `/#/contact` and the footer show `support@raderah.ir`; `hello@raderah.ir` is nowhere | idem |
| Roomit link (staff) | admin panel → course editor → «لینک کلاس در رومیت» saved; the public catalog, the anonymous course page and search (cookie-less Node `fetch`) do not contain the URL; the staff session receives it (the editor needs it) but, not enrolled, gets no classroom button | idem |
| Roomit link (learner) | the enrolled learner sees «ورود به کلاس در Roomit (رومیت)» with `href` = the stored link on the course page and «ورود به کلاس» on the dashboard; `GET /courses/:id/classroom` with the learner session answers the link | idem |

Every journey also asserts **no uncaught page errors** and **no `javascript:`/`data:` links** in the DOM.

Content update (2026-12-31) harness notes: the e2e API runs on the `local` storage driver (`e2e/.setup/storage`,
git-ignored) so the setup can seed the four packages exactly as a laptop does; a `request.newContext()` created
**inside a test** inherits that test's `use.storageState` cookies (it is not an anonymous client — use Node's
`fetch` for public-response assertions); the compiled seed resolves the bundled ZIPs from the source tree
because `tsc` copies no binary assets into `dist/`.

```bash
npm run build -w @raderah/api && npm run test:e2e          # first time: npx playwright install chromium
E2E_DATABASE_URL=postgresql://… npx playwright test        # another database (CI does this)
```

Run locally in this environment: **10 passed** three times in a row after a failing run (~33 s each, ~2.5 min while every page still waited for Google Fonts). CI: job `e2e` (PostgreSQL 18 + Redis services, Chromium with system
dependencies, HTML report and traces uploaded on failure). While adding the job the workflow file was found to lack its top-level
`jobs:` key (every job sat at the root, which GitHub rejects) — fixed in the same commit; the workflow is validated as YAML
with all eight jobs (`lockfile`, `static`, `build`, `api-tests`, `e2e`, `web-tests`, `docker`, `audit`) and will run for the first
time once the branch is on GitHub.
CSS check: 790 preview rules preserved, 66 utility classes added.

## Phase 10 — deployment preparation

| Area | Tests | Type |
| --- | --- | --- |
| `load_env_file` (scripts/lib.sh): inline comments, quotes, escapes and `export` read like docker compose; `$(touch …)`, `${HOME}` and `` `id` `` are **data** (nothing executed, marker never created); `$` refused with a hint; malformed lines / unterminated quotes stop with `file:line: KEY`; world-readable secret file → warning | `tests/ops-scripts.test.ts` (3) | vitest (spawns bash) |
| Presigned links: signed for the configured endpoint (path-style bucket, credential scope, expiry) · exactly the public endpoint host when `S3_PUBLIC_ENDPOINT` is set (the private address never appears in the link) · in-memory driver has no links | `apps/api/src/storage/storage.service.test.ts` (3) | unit (presigning is local — no network) |
| Production storage rules: private `http://` endpoint accepted only together with an exact `https://` public endpoint; `http://` public endpoint or one with a path refused; the old rule still holds without a public endpoint | `apps/api/src/config/env.test.ts` (+2 cases) | unit |

Verification with real binaries (no docker needed here — the images were pulled from the registry and run directly):

| What | Result |
| --- | --- |
| nginx **1.30.9** (`nginx -t`) on `infra/nginx/nginx.conf` + each rendered template (`templates-tls` with a self-signed certificate for both names, `templates-http`), with compose upstream names mapped to loopback and unprivileged ports | **`syntax is ok`, `test is successful`** for both |
| nginx **1.30.9** running the TLS template + Garage **2.6.0** (`/tmp/garage-image/garage`, fresh single-node) + `scripts/storage-smoke.mjs` with `S3_ENDPOINT=http://127.0.0.1:3900` and `S3_PUBLIC_ENDPOINT=https://localhost:8443` (certificate trusted through `NODE_EXTRA_CA_CERTS`) | `put` ok · `get` byte-identical · **`signed link via S3_PUBLIC_ENDPOINT` → `HTTP 200, attachment`** (an object written on the private endpoint fetched back through the TLS proxy by a link signed for the public host — `Host` preserved) · `delete` ok · bucket check ok |
| Routing checks on the running nginx | SPA block `200`, plain HTTP `301 → https`, unsigned request on the object-storage host → Garage's `403` (proxied, never the SPA) |
| Shell scripts (`deploy.sh`, `backup.sh`, `restore.sh`, `rollback.sh`, `smoke.sh`, `lib.sh`) | `bash -n` clean; reviewed line by line; **not executed against a real host** (no docker here) — first run happens at deployment |

Totals after Phase 10: API **167 tests / 21 suites**, web **23 tests / 6 suites**, E2E **10 journeys**, all passing.

Totals after the content update of 2026-12-31 (local, PostgreSQL 18 + Redis 8 without Docker): API **188 tests / 22
suites**, web **30 tests / 8 suites**, E2E **15 journeys** (38.5 s), all passing; `typecheck:all`, `lint` (0 errors,
48 pre-existing warnings — unchanged from `main`), `format:check` and `build:all` clean.

## GitHub Actions — first run and the CI fixes

The first run on the published branch ([`52701889435`](https://github.com/ayysana/RadeRahV2/actions/runs/52701889435), on `2bf4d54`)
passed `lockfile`, `static`, `build`, `e2e` (10 journeys on a GitHub runner), `web-tests` and `audit`, and failed two jobs — both
genuine problems of the workflow, not of the application:

| Failure | Root cause | Fix | Verified locally (no Docker here) |
| --- | --- | --- | --- |
| `api-tests`: "bind source path does not exist: …/infra/garage/garage.toml" (in "Initialize containers") | GitHub Actions starts `services:` before the job's steps — before the checkout — so a service container can never bind-mount a repository file; the path matched a real tracked file | `996d50a`: Garage started by a step after the checkout with the new throwaway `infra/garage/garage.ci.toml` (secrets via environment), waiting for `/garage status`, plus a storage-smoke step | Real Garage 2.6.0 with this file and the CI environment: HEALTHY node, default key + bucket created, the smoke passes (put → get → presigned link → delete → bucket check) |
| `docker`: `curl: (35) SSL_ERROR_SYSCALL in connection to 127.0.0.1:8443` (TLS step) | The check published on a fixed port; on the shared runner image a foreign process listens on `127.0.0.1:8443`, so loopback connections never reached the container; the retry loop hid everything but the last curl message | `b8cb6e3`: `scripts/ci/web-image-checks.sh` — fresh free port bound to `127.0.0.1` per check, certificate trusted through `--cacert` (never `-k`), both names, HSTS, redirects, files. proxy; container state, logs and host listeners printed on any failure | Real nginx 1.30.9 on both templates: `tls_assertions` and `http_assertions` pass on fresh free ports; a foreign plain-HTTP listener makes them fail loudly |

### The repository-wide failure (December 30) — what it actually was

Every run on every branch (pushes to `main`, Dependabot PRs `#4`–`#8`) failed the same two steps
while six other jobs stayed green. Not the action pins (all v7 SHAs valid — adopted anyway in
`df523f3`), not Compose (both files validate on v2.29.7–v2.39.4), not openssl (the script's
certificate command succeeds on OpenSSL 3.0.2, 3.0.13 and 3.5.10 — all three verified with the
actual Ubuntu binaries).

| Root cause | Fingerprint on the runner | Fix |
| --- | --- | --- |
| `--health-cmd "/garage status"` is executed through `/bin/sh`; the Garage image contains **no shell at all** — the check could never run, so the container was "unhealthy" after 5 s + 30 × 2 s = exactly the observed **67 s**, always | `api-tests` → "Start Garage …" fails at a constant ~67 s; everything behind it skipped | `29f8bda`: readiness polled with `docker exec garage /garage status` (exec form — no shell involved, env inherited); a dead container fails fast; `::error` + state + logs on failure |
| `read -r code location < <(curl … -w '…')`: curl's `-w` output has **no trailing newline**, `read` returns 1 at EOF, and under `set -euo pipefail` the script **exits 1 with no message** — after every real assertion had already passed (~1 s on a warm runner) | `docker` → "Web image — production TLS template" fails in 1–2 s; the only annotation is the generic "Process completed with exit code 1"; reproduced locally with the real nginx binary | `c84a2df`: command substitution instead of `read`; openssl stderr kept + output files verified; `nginx -t` output always printed; `die()` emits `::error`; cert dir 755; back-to-back `free_port` can't collide |
| react and react-dom bumped **separately** (PRs `#5`/`#8`): the types pair is a peer dependency, so each PR's `npm ci` fails with **ERESOLVE** (reproduced in both PRs' worktrees) | those two PRs fail `npm ci` in 5 jobs each; "Build API runtime image" fails the same way inside the build | `40b1bf6`: all four move in lockstep (react / react-dom 19.3.1, `@types/react` 19.3.4, `@types/react-dom` 19.3.0) |

Verified locally on the real binaries (PostgreSQL 17 + Redis 7 + Garage 2.6.0 + nginx 1.30.9,
no Docker here): clean `npm ci` with zero lockfile drift · 23/23 web tests · `typecheck:all` · lint ·
`format:check` · production build · **167/167 API tests** · migration drift "No difference detected" ·
storage smoke against real Garage · development seed idempotent (exactly one student) · production
seed creates **0 accounts** · **10/10 E2E journeys on React 19** · web-image-checks `http` + `tls`
(three consecutive runs) · compose dev+prod. The audit job is unchanged (`continue-on-error`,
as before).

### The api-tests failure that surfaced once Garage worked (December 30, evening)

With A–C fixed, the first GitHub run that actually reached the API test step
([`52744682156`](https://github.com/ayysana/RadeRahV2/actions/runs/52744682156) / main merge
[`52744638105`](https://github.com/ayysana/RadeRahV2/actions/runs/52744638105), 7/8 jobs green)
failed it after 26 s: jest runs two parallel workers in CI, and every suite truncates the whole
shared database — one worker's truncate/reseed races the other's inserts. Reproduced locally with
the exact CI invocation (6 suites / 53 tests: unique-constraint violations, `deadlock detected`,
one rate-limit test polluted through shared Redis).

| Root cause | Fix | Verified |
| --- | --- | --- |
| Parallel jest workers share one PostgreSQL database and one Redis; `createTestAppWithDb` truncates every table per suite — safe sequentially, destructive in parallel | `apps/api/test/worker-isolation.ts` (jest `setupFiles`): per-worker database `<template>_w<id>` cloned from the migrated template (recreated on migration-history mismatch) + per-worker Redis logical DB; `DATABASE_URL`/`REDIS_URL` rewritten per worker. Suites within a worker stay sequential | `CI=true npm test -w @raderah/api -- --coverage` (2 workers, the exact CI invocation): **167/167, four consecutive runs**, `raderah_test_w1`/`_w2` created as expected. Whole api-tests chain re-validated on PostgreSQL 18 + Redis 7.4 + Garage 2.6.0: migrate ✓ · drift ✓ · storage smoke ✓ · dev seed idempotent ✓ · production seed 0 accounts ✓. E2E 10/10 on the same stack |

Browser (headless Chromium, dev stack, staff session with TOTP): the panel shows the role badge and twelve tabs; the overview renders real counts (users, suspended, active enrolments, pending reviews, published/draft courses, revenue, wallet balances, staff) and the pending payments/reviews lists; "ثبت‌نام‌ها", "مجوزهای پخش", "مالی" (orders and gateway payments with names, amounts and action buttons), "تنظیمات" and "گزارش‌ها" all load server data; changing a setting as `ADMIN` is refused by the API (`403`) and the page shows "دسترسی انجام این عملیات نداری." while the value stays unchanged; a file is switched to "فقط ثبت‌نام‌شدگان یک دوره" from the modal, the list shows the badge, anonymous download → `403`, an enrolled learner → redirect to the file; restored to public afterwards. Bugs found in the browser and fixed: external files had an empty download link on the public page (now every download goes through the API route), the admin modal could not show an existing file's link (staff detail route added), and replacing the overview markup dropped two approved utility classes (`p-3.5`, `sm:block`) from the build (restored in the equivalent markup).
