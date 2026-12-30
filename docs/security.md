# Security

This document tracks the security controls of the platform. It grows with each hardening phase; Phase 8
performs the comprehensive review and lists the verification results.

## Phase 0 — baseline controls (implemented and verified)

| Control | Where | Verified by |
| --- | --- | --- |
| Fail-fast configuration validation (all env at boot, every problem listed) | `apps/api/src/config/env.ts` | `env.test.ts` (6 tests) |
| Production hardening: exact `https://` CORS allow-list required, `*` rejected | `env.ts` superRefine | `env.test.ts` |
| Security headers (CSP, HSTS, X-Frame-Options, nosniff, Referrer-Policy, Permissions-Policy) on the web origin | `infra/nginx/snippets/security-headers.conf` | CI Docker job + `scripts/smoke.sh` |
| Helmet on the API (no CSP: JSON API) | `main.ts` | `health.integration.test.ts` |
| CORS allow-list with credentials; disallowed origins receive no CORS headers | `app.setup.ts` | `health.integration.test.ts` |
| Correlation id on every request/response (`X-Request-Id`), validated before use | `common/request-id.middleware.ts` | `health.integration.test.ts` |
| Errors never leak internals; Prisma errors mapped (`P2002`→409, `P2025`→404), 5xx logged with request id | `common/exception.filter.ts` | `health.integration.test.ts` |
| Validation with zod on every validated DTO; unknown keys stripped | `common/zod-validation.pipe.ts` | `zod-validation.pipe.test.ts` |
| Cryptographic primitives: CSPRNG OTP digits (rejection sampling), 32-byte tokens, SHA-256/HMAC, constant-time compare | `common/crypto.ts` | `crypto.test.ts` |
| Logs exclude headers, cookies, bodies and query strings; PII masks for phone/email | `logging.module.ts`, `crypto.ts` | manual (JSON log inspection) |
| Data services on an internal network without egress, no published DB/Redis/S3 ports in production | `infra/docker-compose.prod.yml` | CI `compose config` + manual review |
| API container: non-root, read-only FS, all capabilities dropped, no-new-privileges | `apps/api/Dockerfile`, compose | CI Docker job |
| Defense-in-depth rate limits at nginx (`api_auth` 60 r/m per IP, `api_general` 30 r/s) | `infra/nginx/nginx.conf` | — |
| TLS 1.2/1.3 only, HSTS, `nginx -t` in image; secrets only via env files (never committed) | compose, `.gitignore` | — |

## Known limitations / to do in later phases

- `TRUST_PROXY=true` is required in production so client IPs are trusted for rate limiting.
- CSP directives for SpotPlayer hosts were derived from its official documentation and must be re-checked with real credentials.
- Docker/Compose files are validated by CI on GitHub runners; the sandbox used for development had no Docker daemon.
- The wallet shown in the approved dashboard is still a client-side placeholder until Phase 5 (no money moves); the admin panel's users/courses/reviews tabs are real since Phase 2, the rest waits for Phases 4–6.
- SMS (Kavenegar) and SMTP are real adapters but have **not** been exercised against live accounts (no credentials): 🟡.

## Phase 1 — authentication and identity controls (implemented and tested)

| Control | Where | Verified by |
| --- | --- | --- |
| **Secure by default**: every route needs a session unless `@Public()`; staff routes need a staff session (`@Kinds`), permissions (`@RequirePermission`) and roles (`@Roles`) are evaluated server-side from the database row | `auth/auth.guard.ts`, `auth/principal.ts` | `auth.integration.test.ts`, `staff-auth.integration.test.ts` |
| **Origin validation** on every state-changing request (`Origin` must be in the CORS allow-list; missing/foreign → `403`) — stops login CSRF | `OriginGuard` | same |
| **CSRF**: double-submit token bound to the session (`X-CSRF-Token` == readable cookie, SHA-256 stored on the session row); `SameSite=Lax`, `HttpOnly`, `Secure` in production, host-only or `COOKIE_DOMAIN` | `session.service.ts`, `AuthGuard`, `config/env.ts` | same |
| **Sessions**: 32-byte CSPRNG token, only SHA-256 stored, absolute (30 d students / 12 h staff) + idle (7 d) expiry, listing, per-device revocation, revoked on suspension/role change/password change | `session.service.ts` | same |
| **Student OTP**: CSPRNG 6-digit code, stored only as `HMAC-SHA-256(secret, phone|code)`, TTL 120 s, single-use, all older codes invalidated, 10 attempts max, resend cooldown 90 s, 5 codes/phone/h, 20 codes/IP/h, 10 verify/phone/h | `otp.service.ts`, `config/env.ts` | same + `crypto.test.ts` |
| **Phone normalisation** to E.164 (`+989xxxxxxxxx`) with Persian/Arabic digit conversion; invalid numbers rejected before any work | `packages/shared` (`normalizePhone`), `phoneField` | same |
| **PII encrypted at rest**: phone/e-mail columns sealed with deterministic AES-256-GCM (`FIELD_ENCRYPTION_KEY`), equality lookups and UNIQUE indexes preserved; GCM `authTagLength` pinned (truncated tags rejected) | `crypto/field-cipher.ts` | `crypto/field-cipher.test.ts` |
| **Staff password**: argon2id (m=19456, t=2, p=1), constant-time path for unknown accounts, identical error wording (no enumeration oracle — the "attempts left" hint was removed after a test caught it) | `auth/password.ts`, `staff-auth.service.ts` | `staff-auth.integration.test.ts` |
| **Lockout**: 5 failures → 15 min (`423 ACCOUNT_LOCKED`, `Retry-After`), counters reset on success, expiry re-arms the counter | `staff-auth.service.ts` | same |
| **Mandatory MFA**: password never yields a session; a 5-minute single-use ticket → TOTP (RFC 6238, ±1 step) or one-time recovery code; **replay protection** (`mfaLastCounter` compare-and-set); secret sealed under a separate key (`MFA_ENCRYPTION_KEY`); 10 recovery codes stored as SHA-256 | `mfa.service.ts`, `crypto/totp.ts` | same + `crypto/field-cipher.test.ts` (RFC 6238 vectors) |
| **Invitation-only staff provisioning**: no default password exists anywhere; single-use 72 h token (only its SHA-256 stored) travels by e-mail/terminal; first admin via `npm run admin:invite` | `invitations.service.ts`, `scripts/create-invitation.ts` | same |
| **Shared rate limiting** (Redis Lua INCR/PEXPIRE, required in production); Redis outage → local per-replica fallback (degraded, never fully open) surfaced by `/health/ready` | `ratelimit.service.ts`, `health.controller.ts` | `ratelimit.integration.test.ts` |
| **Audit trail**: append-only rows for every auth/admin event with PII masking and secret-like keys dropped | `audit.service.ts` | `staff-auth.integration.test.ts` |
| **Logging**: OTP codes never logged; the dev "console" SMS provider writes to stderr only (refused in production); pino serializers omit headers/cookies/bodies | `sms.service.ts`, `logging.module.ts` | manual (log inspection) |
| **Production hardening extended**: real SMS provider + API key, SMTP, `https://` `PUBLIC_WEB_URL`, distinct MFA/PII keys, Redis, `TRUST_PROXY` — all enforced at boot | `config/env.ts` | `env.test.ts` (8 tests) |
| Frontend never sees the session token (HttpOnly); API base is same-origin (Vite proxy / nginx) | `src/lib/api.ts`, `src/lib/auth.tsx` | `api.test.ts`, browser E2E (see `docs/testing.md`) |

## Phase 2 — catalog, learning and reviews (implemented and tested)

| Control | Where | Verified by |
| --- | --- | --- |
| **Catalog visibility**: drafts, archived courses and inactive majors are never returned by public routes; `GET /courses/:id` yields drafts only to a staff session with `content.read` | `catalog.service.ts` (`VISIBLE_COURSE`) | `learning.integration.test.ts` |
| **Enrolment gate**: priced courses return `402` instead of a free enrolment (paid access exists only through the Phase 5 checkout); paid enrolments cannot be cancelled by the student | `learning.service.ts` | same |
| **Server-computed progress**: the client only reports a position; completion needs a credible position (≤ duration + 60 s) and ≥ 90 % of the duration, positions are clamped, `completedAt` never reopens; `progressPct` is derived, never accepted from the client | `learning.service.ts` | same |
| **Review integrity**: only enrolled students review, one review per student/course, 10 submissions per hour, every (re)submission returns to `PENDING`, only approved reviews are public and counted in ratings; rejection requires a reason | `learning.service.ts`, `ratelimit.service.ts` | same |
| **Content permissions**: every `/content/*` route requires `content.manage`; enrolment/review administration requires `enrollments.manage` / `reviews.moderate`; students and editors are rejected (`403`) | `content.controller.ts`, `learning.admin.controller.ts`, `auth.guard.ts` | same |
| **Update semantics**: partial update schemas carry no defaults (omitting `sortOrder` keeps the stored value); immutable keys (`id`, parent, slug) are ignored on update | `packages/shared`, `content.service.ts` | same |
| **Integrity constraints** in the database (rating range, comment length, progress range, non-negative prices/durations) stop bad data even if a code path is missed | `migrations/20261230001000_integrity_constraints` | same (direct writes rejected) |
| **Key loss / corrupted sealed data degrades instead of failing**: a phone/e-mail that cannot be opened with `FIELD_ENCRYPTION_KEY` yields `null` for that row (logged by user id, never the value) rather than a 500 for the whole list; cipher failures are a typed `FieldCipherError` | `crypto/field-cipher.ts`, `users/users.service.ts` | `staff-auth.integration.test.ts`, `crypto/field-cipher.test.ts` |
| Atomic replacement of a course's item list and manual enrolment / status changes are audited | `content.service.ts`, `learning.service.ts`, `audit.service.ts` | same |
| Frontend never trusts itself for progress or moderation: the course page shows only server-approved reviews, statuses come from `GET /me/reviews` and `GET /me/enrollments` | `src/pages/Courses.tsx`, `src/pages/Dashboard.tsx`, `src/lib/store.tsx` | browser E2E (see `docs/testing.md`) |

## Phase 3 — SpotPlayer and hosted video (implemented and tested against a mock; 🟡 live panel not exercised)

| Control | Where | Verified by |
| --- | --- | --- |
| **No mock in production**: `SPOTPLAYER_PROVIDER=panel` + key, `https://` panel/app origins, test licences refused — enforced at boot | `config/env.ts` | `env.test.ts` |
| **Honesty of the provider**: a licence is recorded `ACTIVE` only when the panel answered with `_id` + `key`; every failure is `FAILED` with a short error; the mock never contacts SpotPlayer and `/spotx` answers `503` instead of faking a cookie | `spotplayer.providers.ts`, `spotplayer.service.ts` | `spotplayer.test.ts`, `spotplayer.integration.test.ts` |
| **Revocation is never claimed unless it happened**: a licence stays `ACTIVE` with `lastError` when the panel rejects the block | `licences.service.ts` | `spotplayer.integration.test.ts` |
| **Outbound calls**: fixed `https://` origins (no user-controlled URL), `$API` key only in the request header and never logged, 10 s timeout, `redirect: "error"`, remote ids validated before use, error text sanitised to one short line | `spotplayer.providers.ts`, `spotplayer.service.ts` | `spotplayer.test.ts` |
| **`/spotx` hardening**: public but rate limited per IP (outbound request per call), cookie value must be lowercase hex (forwarded verbatim, nothing else), a still-valid cookie needs no outbound call, `Secure` in production, `SameSite=Lax`, host-only unless `COOKIE_DOMAIN`, never HttpOnly (required by the player) | `spotplayer.controllers.ts` | `spotplayer.integration.test.ts` |
| **Licence key exposure**: sealed at rest; returned only to its owner on an active enrolment; the admin list never contains it; a cancelled enrolment or a suspended account closes the page and blocks the licence | `licences.service.ts`, `learning.service.ts`, `users.admin.controller.ts` | `spotplayer.integration.test.ts` |
| **Progress cannot be faked by a single request**: presence heartbeat with a 60 s gap cap and a 15 s grace, 90 % completion, permanent completion | `learning.service.ts` | `learning.integration.test.ts` |
| **Personal data sent to SpotPlayer** (required by its API): learner full name and phone (or e-mail for staff) as the licence watermark; documented in the privacy notice — the live page `/#/privacy` | `licences.service.ts` | manual |
| CSP allows the player script/styles from `app.spotplayer.ir` and connections to `*.spotplayer.ir`; **must be re-checked with real credentials** (the player's actual endpoints may differ) | `infra/nginx/snippets/security-headers.conf` | manual |

## Phase 4 — file uploads, object storage and the articles CMS (implemented and tested)

| Control | Where | Verified by |
| --- | --- | --- |
| **No mock storage in production**: `STORAGE_DRIVER=s3` with endpoint, bucket and keys is required at boot; the in-memory driver is refused | `config/env.ts` | `env.test.ts` |
| **Upload size bounded before the body is read**: `express.raw` with `limit = UPLOAD_MAX_MB` (25 MB) on the upload route only — everything over it is answered `413` with a fixed sentence (never Express's raw error text) and nothing is stored | `app.setup.ts`, `exception.filter.ts` | `library.integration.test.ts` |
| **Allow-list by extension, not by client-declared type**: only pdf, zip, doc/docx, ppt/pptx, xls/xlsx, png/jpg/jpeg/webp, mp3, mp4; MIME type and display label are derived on the server from the extension — the `Content-Type` the client sends is ignored. Executables, HTML/SVG and scripts are never stored (→ `415`). Empty body → `400` | `library.service.ts` | `library.integration.test.ts` |
| **Downloads cannot be used to serve attacker HTML**: stored objects are streamed with the server-derived MIME type and `Content-Disposition: attachment` (plus `Cache-Control: no-store`); signed S3 links carry `response-content-disposition` | `library.controllers.ts`, `storage.service.ts` | `library.integration.test.ts` |
| **Restricted files**: `RESTRICTED` requires a `courseId` at upload/create (`400` otherwise) and an **active/completed student enrolment** in that course at download; staff sessions do not count; anonymous → `403` | `library.service.ts` | `library.integration.test.ts` |
| **External links**: `http(s)` URLs only (`javascript:` and other schemes → `400`); the API answers with a `302` to the stored URL — never fetched by the server (no SSRF surface) | `packages/shared` schemas, `library.service.ts` | `library.integration.test.ts` |
| **Internal fields stay internal**: `FileDto` never carries `storageKey`/`sha256`/object URLs; downloads go through our route which resolves a short-lived signed link (default 10 min, configurable with `DOWNLOAD_LINK_SECONDS`) | `library.service.ts` | `library.integration.test.ts` |
| **Integrity of shared objects**: content-addressed keys mean identical uploads share one object; it is removed only when the last row referencing it is deleted (also when a failed insert must be rolled back) — one user's delete can never break another file | `library.service.ts` | `library.integration.test.ts` |
| **Management is staff-only**: every upload/create/update/delete requires the `content.manage` permission through the CSRF-protected staff session (`403` for students); each change is audited (`file.*`, `article.*`) | controllers, `audit` | `library.integration.test.ts` |
| **Article bodies are Markdown, never HTML**: bodies are rendered to React elements without `dangerouslySetInnerHTML` (`src/lib/md.ts`), so script injection through CMS content is impossible; drafts/archived articles are invisible to the public (`404`) and do not count views | `library.service.ts`, `src/lib/md.ts` | `library.integration.test.ts`, `md.test.ts` |
| **Deletion integrity**: an article referenced as "related" by another article cannot be deleted (`409`); `relatedId` must name an existing article | `library.service.ts` | `library.integration.test.ts` |
| **Reverse proxy**: nginx keeps the 1 MB default for SPA/JSON traffic and allows 26 MB on `/api/v1/files/upload` only (must stay ≥ `UPLOAD_MAX_MB`); the config is exercised by CI starting the web image | `infra/nginx/snippets/locations.conf` | CI `docker` job |

Not in this phase (by design): virus scanning of uploads (uploads are staff-only and served as attachments, never executed or inlined; a scanner can be added behind `StorageService.put` before launch), per-user upload quotas (only staff upload). 🟡 S3 driver verified against a local Garage instance, not against the production provider.

## Phase 5 — payments, wallet and invoices (implemented and tested against the documented gateway contracts; 🟡 live gateways not exercised)

| Control | Where | Verified by |
| --- | --- | --- |
| **No fake or sandbox gateway in production**: `PAYMENT_PROVIDER` must be `zarinpal`, `idpay` or `disabled`; `fake` and `PAYMENT_SANDBOX=true` stop the boot; a real gateway needs its credential and an `https://` API origin | `config/env.ts` | `env.test.ts` |
| **Never trust the client or the callback**: the amount sent to the gateway is the server's stored value (order total / validated top-up — an `amountToman` sent for an order is ignored by the schema); `Status=OK` on the callback is not proof; the status is set by the gateway's verify answer only | `payments.service.ts`, `gateways.ts` | `billing.integration.test.ts` ("lied" callback, ignored amount) |
| **Exactly-once settlement**: row lock on the payment + status re-check in one transaction together with the ledger row / order update / invoice; duplicate callbacks, reconcile ticks and manual checks never credit twice | `payments.service.ts` | `billing.integration.test.ts` |
| **Gateway answer classification**: network errors, timeouts and 5xx are *not conclusive* — the payment stays open (never declared failed or paid); only a gateway statement (code/status or a 4xx error body) closes it; error text is sanitised to one short secret-free line | `gateways.ts` | `gateways.test.ts` |
| **Wallet integrity**: append-only ledger, `FOR UPDATE` lock, DB CHECKs (non-negative balance, sign per kind), welcome bonus once per account (partial unique index) | `wallet.service.ts`, migration | `billing.integration.test.ts` |
| **Callback hardening**: public but Origin-exempt only by path, rate limited per IP (each call costs an outbound request), reference validated (≤ 120 chars), our echoed `gatewayOrderId` must match for IDPay, unknown references land on a generic error page without distinguishing "unknown" from "belongs to someone else" | `billing.controllers.ts`, `auth.constants.ts` | `billing.integration.test.ts` |
| **Ownership**: payments, orders and invoices are readable by their owner (staff with `finance.*` for administration) only; staff sessions have no wallet (`403`); all administration is RBAC-protected and audited (`billing.*` actions); a manual refund is recorded as such — money is never claimed to have moved | controllers, `audit` | `billing.integration.test.ts` |
| **Credentials**: `ZARINPAL_MERCHANT_ID` / `IDPAY_API_KEY` travel only in the outbound body/headers and are never logged, echoed or included in errors | `gateways.ts` | `gateways.test.ts` |
| **Personal data sent to gateways**: the learner's mobile (as the gateways' fraud-check hint) and the purchase description; documented in the privacy notice — the live page `/#/privacy` | `payments.service.ts` | manual |

Not in this phase: refunds *through the gateway's own API* are not implemented (ZarinPal refunds need panel-side permission, IDPay has no refund endpoint) — staff refunds either return the money to the wallet or are recorded as manual refunds; settlements are handled in the gateway panels. 🟡 The real gateways were not exercised (no merchant account): both adapters are implemented and tested against the published contracts only.

## Phase 6 — administration panel (implemented and tested)

| Control | Where | Verified by |
| --- | --- | --- |
| **Every admin route is RBAC-protected server-side**; the panel only shows the tabs the role may use (`TAB_PERMISSION` ↔ `ROLE_PERMISSIONS`), and an unknown tab falls back to the first allowed one | `billing.controllers.ts`, `settings.controller.ts`, `src/pages/Admin.tsx` | `billing.integration.test.ts` ("administration"), `settings.integration.test.ts` |
| **Settings are typed and validated**: only registered keys, each with its own zod schema; unknown keys and invalid values → `400`; changes are audited with the actor; `settings.manage` belongs to `SUPER_ADMIN` only (an `ADMIN` can read but not change — enforced by the API and shown honestly as a refusal in the UI) | `setting-keys.ts`, `settings.service.ts` | `settings.integration.test.ts` |
| **Secrets never live in settings**: gateway credentials and keys come from the environment and are not editable or readable through the API | `setting-keys.ts` (registry), `config/env.ts` | review |
| **Public settings surface is explicit**: only `isPublic` keys are served to anonymous visitors; new keys appear at boot without a re-seed (idempotent `ensureDefaults` in `onModuleInit`) | `settings.service.ts` | `settings.integration.test.ts` |
| **External file links are staff-only data**: the public `FileDto` carries no URL; the detail route needs `content.read`; public downloads always go through the API route (which applies the enrolment rule for `RESTRICTED` files) | `library.service.ts`, `src/lib/library.ts` | `library.integration.test.ts` |
| **Admin lists expose names, not identifiers of gateways**: `authority`/`gatewayOrderId` never appear in orders/payments lists; the overview returns aggregates only | `orders.service.ts`, `payments.service.ts` | `billing.integration.test.ts` |
| **Audit trail is read-only through the API** and contains no secrets by construction (metadata is written explicitly per action) | `audit.controller.ts` | `audit` tests (Phase 1) |

## Phase 7 — notifications, mail and contact inbox (implemented and tested)

| Control | Where | Verified by |
| --- | --- | --- |
| **A mail is "SENT" only when the provider confirmed it**: every attempt is a `mail_logs` row; the console/mock providers are refused in production (`MAIL_PROVIDER=smtp`); a `SENT` row must carry `sentAt`, a `FAILED` row an `error`; retries are bounded (`MAIL_MAX_ATTEMPTS = 3`) and never turn a failure into a success | `notifications.service.ts`, migration CHECKs, `config/env.ts` | `notifications.integration.test.ts` |
| **Delivery failures never block business flows**: hooks run after the money transaction committed; the e-mail is sent in the background and awaited on shutdown; a failing notification is logged, never thrown into a payment | `wallet.service.ts`, `orders.service.ts`, `payments.service.ts`, `learning.service.ts` | `notifications.integration.test.ts` |
| **Recipients' addresses are sealed and masked**: `toEnc` is field-encrypted; the admin mail log returns `s***e@example.com` only; the full address never reaches the browser | `notifications.service.ts` (`maskEmail`) | `notifications.integration.test.ts` |
| **E-mail content is escaped**: the template escapes title/body/link; links point only at our own web origin (`PUBLIC_WEB_URL` + in-app path) | `renderEmail`, `mail/templates.ts` | review |
| **Broadcast is validated and audited**: staff with `notifications.manage` only; audience limited to ACTIVE students (optionally of one course); `link` must be an in-app path (`https://…`, `//…` → `400`); the audit row stores audience, course, recipient count and the e-mail flag | `notifications.controllers.ts`, `broadcastSchema` | `notifications.integration.test.ts` |
| **Ownership**: lists and unread counts are scoped to the session user; marking read uses `updateMany({ id, userId })`, so a foreign id is a no-op | `notifications.service.ts` | `notifications.integration.test.ts` |
| **Contact form is public but bounded**: Origin-checked CSRF, zod validation (one contact channel, body 10–4000), rate limited per IP (5 / hour), e-mail/phone sealed at rest and decrypted only for staff with `messages.manage`; every status change audited | `contact.service.ts`, `contactCreateSchema` | `notifications.integration.test.ts` |
| **No secrets or OTPs in mail**: notification bodies are built server-side from amounts, titles and the staff's broadcast text; no credential ever flows through this module | review | review |

## Phase 8 — security review (findings, fixes, accepted risks)

Method: three independent read-only reviews of the whole implementation (① auth/session/CSRF/RBAC/PII/logging/headers/compose,
② payments/wallet/orders/notifications/contact, ③ learning/catalog/content/library/SpotPlayer/web) plus a dependency audit and a
review of CI and the operational scripts. Every finding below was reproduced against the code before it was fixed; each fix has a
regression test (suite in brackets). Status is the state of **this** commit.

| # | Severity | Finding | Fix | Verified by |
| --- | --- | --- | --- | --- |
| B1 | **High** | After a staff refund, reading or re-checking the still-`PAID` gateway payment re-delivered the **refunded** order (`deliver` never looked at the order status): money back **and** access restored. | `OrdersService.deliver` only acts on `PAID` orders; `notifyDelivered` likewise; the payment read/check paths go through it. | `billing.integration.test.ts` ("a refunded gateway-paid order is not re-opened…") |
| B2 | Medium | The reconciliation loop verified open payments after 60 s and treated the gateway's "not paid" answer as final → a learner still on the bank page (>60 s) could have the payment closed under them; a later real payment could not settle. | "Unpaid" is only final from the callback or after the payment window (`PAYMENT_TTL_MS`, 30 min, matches the order TTL); stale payments get one last verification and are then closed; a **verified** payment reopens a `FAILED` row (callback/check only — never the reconciler). Audit rows carry `reopened`. | `billing.integration.test.ts` ("an unpaid payment stays open until its window closes…") |
| B3 | Medium | A second verified payment for an already-paid order (stale tab, other gateway) was banked with a second purchase invoice and nothing credited. | The gateway-verified amount returns to the wallet as a `TOPUP` ledger row with its own `TOPUP` invoice and a notification; re-initiating for the same order reopens the existing open payment instead of creating another. | `billing.integration.test.ts` ("a second verified payment…") |
| B4 | Low | Any staff role (incl. `EDITOR`) could read, and trigger gateway verification of, any user's payment; any staff role could read any invoice (name + phone). | Non-owners need `finance.read` (reads) / `finance.manage` (check); strangers and editors get the same `404`. | `billing.integration.test.ts` ("editors cannot read, check…") |
| B5 | Low | IDPay's verify answer was not compared for the amount. | The echoed rial amount must equal our toman × 10, otherwise the verdict is `ERROR` (nothing concluded, retried / surfaced). | `gateways.test.ts` |
| B6 | Low | Wallet `Int` column could overflow (opaque 500; a paid top-up would stay pending). | Credits that would not be stored are refused before any money moves (initiation, adjustments, ledger); message names the cap. | `billing.integration.test.ts` ("the wallet refuses balances…") |
| B7 | Low | The mail retry had no row lease (two replicas could send twice); a broadcast's mail lived only in memory (lost on restart). | Rows are claimed atomically (`updatedAt` compare-and-set) before sending; broadcasts write their `PENDING` delivery rows first, so `retryMail` finishes whatever a restart interrupted. | `notifications.integration.test.ts` ("mail delivery under concurrency", durable broadcast) |
| B8 | Low | "Append-only" ledger was an application convention only. | DB trigger refuses `UPDATE`/`DELETE` on `wallet_transactions` (corrections are reversing entries; accounts with a ledger cannot be deleted — suspend instead). | `billing.integration.test.ts` ("the ledger is append-only…"), migration `20261230140000_security_review` |
| B9 | Info | SMTP error text (may echo the recipient) was stored/logged raw; the gateway never received the learner's mobile hint (the column is sealed). | Errors are e-mail-masked before storage/logging; the mobile is decrypted server-side for the gateway only. | `notifications.integration.test.ts`, review |
| A1 | Low | Staff login revealed account state before the password: `403` for suspended staff and `423` on the 5th wrong try — an e-mail oracle and a lock-out vector. | The password is checked first: strangers get the same generic `401` for unknown, suspended and locked accounts; `423`/`403` only with the correct password. Audit rows keep the reason. | `staff-auth.integration.test.ts` |
| A2 | Low | Unauthenticated callers could burn a phone's hourly verify quota with random codes (lock-out of a real learner). | The per-phone quota is consumed only for attempts against a live code (the atomic per-code counter stops guessing). | `auth.integration.test.ts` |
| A3 | Low | SMTP transport never required TLS (a stripped STARTTLS would leak `SMTP_PASS` and enrolment tokens). | `requireTLS` unless the connection is TLS from the start; `tls.minVersion = TLSv1.2`. | review (`mail.service.ts`) |
| A4 | Low | HSTS was dropped on the SPA and all assets (nginx `add_header` is not inherited). | HSTS lives in the shared security-headers snippet → present on every web location. | CI `docker` job (header smoke) once on GitHub |
| A5 | Low | Recovery codes were stored as unsalted SHA-256 (brute-forceable from a dump). | Keyed HMAC under `OTP_HMAC_SECRET`, bound to the user (same design as the OTP). | `staff-auth.integration.test.ts` |
| A6 | Low | An `ADMIN` could reset another `ADMIN`'s MFA and then take the account over with a known password. | MFA reset follows role scope: `ADMIN` → `EDITOR` only; `SUPER_ADMIN` → anyone. | `staff-auth.integration.test.ts` |
| A7 | Low | nginx's strict auth rate zone skipped `/api/v1/staff/auth/` and was case-bypassable. | One case-insensitive regex location covers both auth trees. | review (`locations.conf`), CI |
| A8 | Low | Session cookies used a registrable `Domain` (`COOKIE_DOMAIN=raderah.ir`), so a cookie planted by any subdomain could shadow the real session. | Production issues `__Host-` cookies (no `Domain`, `Secure`, `Path=/`); `COOKIE_DOMAIN` must be empty in production (refused at boot); the API and web read both names. | `cookie-names.test.ts`, `env.test.ts`, `src/lib/api.test.ts` |
| A9 | Info | Exception filter logged full URLs with query strings; audit sanitizer masked only the top level; exception filter registered twice; callback Origin exemption lacked a trailing slash; `@Public()` combined with a restriction would silently disable it; web nginx container ran with full capabilities. | Path-only logging; recursive sanitizer; one registration; exact prefix; fail-closed guard (403 + error log); `cap_drop: ALL` + four capabilities + `no-new-privileges`. | `audit.sanitize.test.ts`, `cookie-names.test.ts`, review |
| C1 | Medium | Staff-stored URLs (`course.link`, lesson `externalUrl`) and Markdown links reached `href`/`window.open` without a scheme check — `javascript:` would run in the site origin wherever the CSP is absent (dev/preview, any non-nginx proxy). | Server: every stored link must be absolute `http(s)` (`httpUrl` schema); web: `safeUrl()` gates every outbound URL — Markdown links **and figure images**, article covers, course links (`window.open` too), lesson links and the gateway `payUrl` redirects. (Amended in the pre-deployment review: the earlier wording claimed only the Markdown/course paths; the payment redirects and image sinks are covered since.) | `learning.integration.test.ts`, `src/lib/safeUrl.test.ts` |
| C2 | Low | The file *update* schema dropped the `http(s)` refine; uploaded files' `mimeType`/`sizeBytes`/`format` were editable. | One refined schema for create and update; uploaded files keep the metadata of their bytes. | `library.integration.test.ts` |
| C3 | Low | Names, e-mails and phones of everyone who signed in on the device stayed in `localStorage` after logout. | Nothing personal is persisted (identity always comes from `/auth/me`); records left by earlier builds are discarded; logout clears the in-memory record. | review (`src/lib/store.tsx`) |
| C4 | Low | Reviews were accepted from cancelled enrolments and for hidden courses; the public review list ignored visibility. | Live enrolment (`ACTIVE`/`COMPLETED`) in a visible course; `/courses/:id/reviews` → `404` for drafts/archived. | `learning.integration.test.ts` |
| C5 | Info | Route parameters were interpolated into API paths without encoding. | The actual control is server-side: every id is a zod-validated bounded string (slug or cuid, length-capped) before it ever reaches a query, so no injection is possible. `encodeURIComponent` is applied on some call sites only (≈6 of ~30 as re-verified in the pre-deployment review); the ids' validated formats make the rest inert. This row previously claimed more than the code did. | review |
| C6 | Info | A licence revoked by a self-cancel stayed revoked after re-enrolling (no access gained; a self-DoS). | Re-enrolment restores a licence revoked as `enrolment`; staff revocations (`staff`, `suspension`) stay until staff restore it (`revokeReason` column). | `spotplayer.integration.test.ts` |
| S1 | **Critical (dependency)** | `fast-xml-parser` ≤ 5.12 (XML entity-expansion DoS) reached production through the pinned AWS S3 SDK 3.954. | `@aws-sdk/client-s3` and `@aws-sdk/s3-request-presigner` → 3.1199.0; the S3 driver re-verified against Garage (`scripts/storage-smoke.mjs`). | `npm audit` (0 critical), smoke script |
| S2 | High (dev) | `vite` ≤ 6.4.5 (network-exposed dev server RCE) and React Router 6 advisories (open redirect in `Link`/`navigate`, ReDoS in `matchPath`). | Vite 6.4.6; React Router 7.18.8 (declarative API unchanged; `future` flags are defaults now) — browser smoke of every route. | `npm audit`, web tests, browser |
| S3 | Low | CI actions were pinned to moving tags. | `actions/checkout`, `setup-node`, `upload-artifact` pinned to commit SHAs; `.github/dependabot.yml` keeps actions and npm packages current. | review |

**Accepted / documented (not fixed here):**
- `effect` (ReDoS) and `mysql2` arrive through `@prisma/client → prisma` and are fixed only by Prisma 8 (a major upgrade of the core ORM late in the project). Neither is reachable from a request: `effect` runs only inside Prisma's config loader and `mysql2` is never loaded with the PostgreSQL adapter. **To do:** schedule the Prisma 8 upgrade and re-audit.
- Dev-only advisories in `jest`/`glob`/`minimatch` and `jsdom`/`parse5` (test tooling) — no runtime exposure.
- The SpotPlayer player script is loaded from `app.spotplayer.ir` without SRI (the vendor script is versioned by a cache-busting query, not a fixed hash) and the CSP allows `dl.spotplayer.ir` for scripts. This is a trust decision about the video vendor: the player runs with page privileges and must be re-checked with real credentials (Phase 3 🟡). If the vendor offers a CORS-enabled pinned build, add `integrity`.
- `LOG_LEVEL=debug|trace` is allowed in production (no sensitive debug logs exist today).
- A CDN/LB in front of nginx would need `set_real_ip_from` + a hop count instead of `TRUST_PROXY=true` (one hop) — documented in `deployment.md`.
- The contact form stores name/subject/body as plain text (only e-mail/phone are sealed): they are the message itself, rendered as text.
- View/download counters can be inflated by anonymous hits (no rate limit) — cosmetic.

## Phase 10 — deployment hardening (implemented and tested)

| Control | Where | Proof |
| --- | --- | --- |
| **Env files are data, never shell code**: `deploy.sh`/`backup.sh`/`restore.sh`/`rollback.sh`/`smoke.sh` used to `source` `infra/.env.prod`; they now parse it (`KEY=value`, comments, quotes) and export with `export "$k=$v"`. No `$()`/`${}` is ever evaluated; `$` outside single quotes is refused; malformed lines stop the script with the line number. (The previous loader also mis-read the template's inline comments: `RR_TLS_ENABLED=true  # …` became `true  # …`.) | `scripts/lib.sh` | `tests/ops-scripts.test.ts` (3) |
| **Presigned downloads leave through TLS**: links are signed for `S3_PUBLIC_ENDPOINT` (exact `https://` origin, validated), a dedicated signing client carries that host, and nginx proxies `files.<domain>` → `garage:3900` with `Host` preserved and paths untouched. The private `http://garage:3900` endpoint (same trust level as PostgreSQL/Redis on the internal network) is accepted **only** together with that public endpoint; otherwise `https://` is required as before. | `apps/api/src/config/env.ts`, `storage.service.ts`, `infra/nginx/templates-*` | `env.test.ts`, `storage.service.test.ts` (3); real nginx 1.30.9 + Garage 2.6.0 locally: object put on the private endpoint, fetched back through the TLS proxy with the public-host link (`HTTP 200, attachment`) |
| **nginx**: the object-storage block is GET-only proxying with its own rate zone, `client_max_body_size 0` (no uploads through it), `proxy_max_temp_file_size 0`; the HTTP `:80` block redirects **both** names to HTTPS and serves the ACME webroot; `web` joins the internal network only to reach Garage (no published ports on Garage). Both templates pass `nginx -t` with the real 1.30.9 binary; CI runs `nginx -t` on the rendered TLS template and checks `files.` routing. | `infra/nginx`, `infra/docker-compose.prod.yml` | local nginx test; CI `docker` job |
| **Deploy and rollback remain non-destructive**: `deploy.sh` exports `GIT_SHA` (so `APP_VERSION`/image label are real), verifies object storage after every deploy, and the backup it takes first is written under a `.partial` name until `pg_dump` succeeded and the archive's table of contents parsed; the object-store archive is taken with Garage stopped (consistent copy) and Garage is restarted by an EXIT trap even on failure. | `scripts/*.sh` | `bash -n`; reviewed line by line |
| **Least privilege of the API container**: it still receives the whole `.env.prod` through `env_file` (including the Garage admin/RPC secrets, which it never uses). Accepted for the single-host launch: splitting the file would add a second secret file to manage; a compromised API could reach Garage's admin API on the internal network either way. Documented in `environment-variables.md`. | `infra/docker-compose.prod.yml` | – |


## Phase 11 — pre-deployment review (2026-12-31): fixes and operational additions

An independent pre-deployment review (deployment path, operations, correctness) was worked through in full.
Everything below is part of this commit; the numbered items refer to that review.

**Deployment blockers (its §2):** the TLS template now loads the certificate from certbot's actual
`live/<domain>/` layout (D1); both templates serve `/.well-known/acme-challenge/` so issuance works in
HTTP mode and renewal works afterwards, on both names (D2); `deploy.sh` builds the `migrate` image with
`api`/`web` — new migrations can never be silently skipped (D3); the API's environment validation runs as
a **pre-flight** inside the freshly built image (`dist/src/scripts/check-config.js`) before anything on
the running stack is touched (D4); the runbook checks out `main` (D5). The HTTP-mode first deploy
publishes on `127.0.0.1` only (`RR_BIND`), and the `:80` default server drops unknown Host headers
instead of echoing them into a redirect.

**Operations (its §3):** unattended certificate renewal (`scripts/renew-cert.sh` + cron) with nginx reload
and served-expiry verification (O1); monitoring/alerting — dead-man's-switch pings from every cron job
(`HEALTHCHECK_PING_URL`), disk-headroom checks in `deploy.sh`/`backup.sh`, an optional `--profile
monitoring` Uptime-Kuma, and `docs/monitoring.md` (O2); the documented backup cron now runs as the
`deploy` user with its own log (O3); a failing object-storage archive step fails the backup instead of
printing "backup complete" over a missing file (O4); backups can be GPG-encrypted
(`BACKUP_GPG_RECIPIENT`) and copied off-site per artifact (`BACKUP_OFFSITE_CMD`) — restore drills are the
documented procedure, and `restore.sh` decrypts `.gpg` and cross-checks the backup's image manifest (O5);
a staging host section is in the runbook (O6); every compose service has CPU/memory limits and a dangling-
image prune policy after deploys (O7); the dependency audit fails CI on critical/high advisories in the
**production** tree (O8); Trivy scans the built images in CI and Dependabot covers Docker base images, and
host hardening (unattended-upgrades, Docker log rotation, the ufw-bypass note) is documented (O9);
nginx timeouts are explicit and `limit_conn` moved to the http level (O10); `.dockerignore` patterns are
depth-correct so `infra/.env.prod`, `infra/certbot/` and `backups/` no longer travel with the build
context (O11).

**Correctness bugs (its §4):** staff/refund cancellations of enrolments are durable
(`enrollments.cancelledBy` + audited re-activation; only a **new** payment after the cancellation — a
re-purchase — re-opens access) (B1); broadcast e-mail is exactly-once (`mail_log.claimedAt` compare-and-set,
SENT rows are never resent) (B2); logout failure surfaces an error instead of a success toast over a live
server session (B3); the admin article editor fetches the real body from the detail endpoint (B4);
reconciliation (order expiry + paid-order repair) runs also when online payments are disabled (B5);
upload bodies are pre-auth-checked (Content-Length 413, cookie-less 401) before any buffering (B6);
ADMIN↔ADMIN role changes are SUPER_ADMIN-only in both directions (B7); demoting staff to STUDENT requires
a phone and clears the staff credentials (B8); un-suspending restores the licences the suspension revoked
(B9); the SpotPlayer watermark uses the decrypted e-mail, never the ciphertext (B10); a student profile
e-mail cannot pre-claim an address a pending invitation carries, and acceptance fails with a clear
conflict instead of a raw P2002 (B11); invitation revocation follows role scope (B12); `audit_logs` is
append-only at the DB level like the wallet ledger (B13); a maintenance tick prunes expired one-time rows,
the mail log and old sessions (B14); the C1/C5 wording above matches the code (B15); `page` is capped so
`skip` cannot overflow Int32 (B16); the public article list reads stored reading stats instead of loading
every 200 KB body, and `/me/enrollments` is batched (B17); public health no longer discloses
version/environment (B18); course edits are audited with before/after values (B19); licence issuance is a
single compare-and-set (B20); the transaction retry recognizes Prisma's `P2034` and `completeProfile`'s
audit row moved outside the retried transaction (B21); a VIDEO item without a duration no longer
self-completes, min/max top-up settings are cross-validated on write (B22).

**Legal/privacy (its §6):** the privacy policy and terms exist as live pages (`/#/privacy`, `/#/terms`),
linked from the footer; the data-removal path is the documented anonymisation procedure below; the eNAMAD
seal renders from the public site settings only when configured.

**Personal data removal — the anonymisation procedure (referenced by docs/backup-and-recovery.md):**

1. The requester proves control of the account (they are signed in) or of a contact channel on it.
2. Staff with `users.manage` — within role scope (an `ADMIN` may anonymise students only) — call
   `POST /api/v1/users/:id/anonymize`. The API erases in place: full name → `کاربر حذف‌شده <id>`,
   sealed phone and e-mail → NULL, password hash, TOTP secrets and recovery codes removed, sessions
   revoked (`anonymized`), in-app notifications deleted. The action is audited (`user.anonymized`).
3. SpotPlayer licences are revoked first (`account anonymized`), so vendor-side playback ends.
4. What deliberately remains, and why: **financial records** (invoices, wallet ledger, orders,
   payments — legal/tax retention; both tables are append-only at the database level), the **audit
   trail** (append-only; already sanitized), and the enrolment rows (progress history tied to the
   account id, no identifiers). Any outstanding wallet balance is resolved by the finance flow before
   the anonymisation is accepted — that is a business decision, not a technical one.
5. Retention of one-time data is automated: OTP rows, MFA challenges and the mail log are pruned by the
   maintenance tick; sessions 30 days after expiry/revocation.

**Audit-log retention (append-only by trigger):** audit rows are kept indefinitely by default. When the
operator decides to archive-and-purge (e.g. an annual export), the only sanctioned path is deliberate
maintenance with the session-local switch — `SET raderah.allow_maintenance = 'on'` — exactly as the
integration tests reset their tables; the application itself never sets it.
