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
| **Personal data sent to SpotPlayer** (required by its API): learner full name and phone as the licence watermark; documented in the privacy notice of the deployment | `licences.service.ts` | manual |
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
| **Personal data sent to gateways**: the learner's mobile (as the gateways' fraud-check hint) and the purchase description; documented for the privacy notice | `payments.service.ts` | manual |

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

