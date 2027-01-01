# API reference

Base path: `https://<host>/api/v1` (nginx → `api:4000`). JSON only. Versioning is URI-based; the first
version is `v1`. OpenAPI/Swagger is not exposed in production (internal API); this document is the contract.

## Conventions

| Topic | Rule |
| --- | --- |
| Success | `200` with `{ "data": … }` (+ `"meta"` for lists: `{ page, pageSize, total, totalPages }`). |
| Error | `{ "error": { "code", "message", "details?", "requestId"? } }`. `message` is Persian, user-facing. |
| Codes | `ApiErrorCode` in `packages/shared/src/index.ts` (e.g. `VALIDATION_FAILED`, `UNAUTHENTICATED`, `FORBIDDEN`, `NOT_FOUND`, `CONFLICT`, `RATE_LIMITED`, `INTERNAL`). |
| Validation | zod schemas (`ZodValidationPipe`); failures → `400 VALIDATION_FAILED` with `details: { "field": "پیام" }`. |
| Lists | `?page=1&pageSize=20` (max 100), optional `q`, `sortBy`, `order`. |
| Authentication | HttpOnly session cookie — `__Host-raderah_session` in production (host-only, `Secure`; no `Domain` can ever be set on it), `raderah_session` in development; both names are read. Every route **requires a session unless documented as public** (secure by default; `@Public()` combined with a restriction is refused at boot-time of the request). Staff-only routes need a staff session. |
| CSRF / origin | Every `POST/PUT/PATCH/DELETE` must carry `Origin` (allow-listed) **and** the header `X-CSRF-Token` equal to the readable cookie (`__Host-raderah_csrf` in production, `raderah_csrf` in development; double-submit bound to the session). Missing/foreign origin or token → `403 CSRF_INVALID`. Server-to-server callbacks are exempt by the exact path prefix `/api/v1/payments/callback/`. |
| Throttling | `429 RATE_LIMITED` with `details.retryAfterSeconds` and a `Retry-After` header. Account lockout → `423 ACCOUNT_LOCKED`. |
| Correlation | Send/accept `X-Request-Id` (8–64 chars `[A-Za-z0-9_-]`); echoed on every response and present in errors. |

## Phase 0 — endpoints

| Method | Path | Auth | Description |
| --- | --- | --- | --- |
| `GET` | `/health` | public | Liveness: `{ status:"ok", service, version, environment, uptimeSeconds, timestamp }`. |
| `GET` | `/health/ready` | public | Readiness: checks the database; `503` with `checks[]` when a dependency is down. |

## Phase 1 — Authentication & identity

### Student (phone OTP) — public routes

| Method | Path | Body | Response `data` |
| --- | --- | --- | --- |
| `POST` | `/auth/otp/request` | `{ phone }` (Persian/Arabic digits, any `09…/989…/+989…` form) | `{ sent: true, resendAfterSeconds: 90, expiresInSeconds: 120 }`. `429` inside the cooldown or over quota; `503` if the SMS provider did not accept the message. |
| `POST` | `/auth/otp/verify` | `{ phone, code }` | `{ user: PrincipalDto, needsProfile }` + **sets session + CSRF cookies**. `400 VALIDATION_FAILED` for a wrong/expired/used code. |
| `POST` | `/staff/auth/login` | `{ email, password }` | `{ mfaRequired: true, ticket, expiresIn }` — never a session. `401` (wrong credentials, same wording for unknown accounts), `423 ACCOUNT_LOCKED` after 5 failures / 15 min, `429` when throttled. |
| `POST` | `/staff/auth/mfa` | `{ ticket, code }` (TOTP) | `{ user, recoveryCodesLeft }` + cookies. Tickets and TOTP codes are single-use (replay → `400`). |
| `POST` | `/staff/auth/recovery` | `{ ticket, code }` (recovery code) | `{ user, recoveryCodesLeft }` + cookies. |
| `POST` | `/staff/auth/accept-invitation` | `{ token, password, fullName? }` | `{ enrollmentRequired: true, ticket, expiresIn, email, fullName }`. `410 GONE` for used/expired invitations. Password: ≥10 chars with a letter and a digit. |
| `POST` | `/staff/auth/enroll` | `{ ticket }` | `{ secret, otpauthUri, email }` for the authenticator app (web renders the QR locally). |
| `POST` | `/staff/auth/enroll/confirm` | `{ ticket, code }` | `{ user, recoveryCodes: string[10] }` + cookies. Codes are shown **once**. |

### Signed-in user (any session kind)

| Method | Path | Body / notes | Response `data` |
| --- | --- | --- | --- |
| `GET` | `/auth/me` | – | `{ user: PrincipalDto, needsProfile }` |
| `POST` | `/auth/logout` | revokes the current session, clears cookies | `{ loggedOut: true }` |
| `GET` | `/auth/sessions` | active sessions of the caller | `{ items: SessionDto[] }` (`isCurrent`, `device`) |
| `DELETE` | `/auth/sessions/:id` | revoke another device (own → `400`) | `{ revoked: true }` |
| `POST` | `/auth/profile/complete` | `{ fullName }` | `{ user, needsProfile: false }` |
| `PATCH` | `/auth/profile` | `{ fullName?, email? }` (e-mail unique, `409` otherwise) | `{ user }` |
| `GET` | `/staff/auth/me` | staff session only | `{ user }` |
| `POST` | `/staff/auth/password` | staff; `{ currentPassword, newPassword }` — revokes every other session | `{ revokedSessions }` |

### Administration (staff sessions; permission checked server-side)

| Method | Path | Permission | Notes |
| --- | --- | --- | --- |
| `GET` | `/users?page&pageSize&q&role&status` | `users.read` | Paged `UserListItem[]` (decrypted phone/e-mail). `q` matches name (contains), phone (exact, any format) and e-mail (exact). |
| `GET` | `/users/:id` | `users.read` | `UserListItem + lockedUntil, failedLoginCount` |
| `PATCH` | `/users/:id` | `users.manage` | `{ status?, role? }`. Hierarchy: only a `SUPER_ADMIN` touches a `SUPER_ADMIN`; `canAssignRole` limits invitations/role changes; own status/role → `400`. Status/role changes revoke the target's sessions. |
| `POST` | `/users/:id/mfa-reset` | `staff.manage` | Clears TOTP + recovery codes, revokes staff sessions (the user re-enrols at next login). Not on yourself (`400`); at least one enrolled `SUPER_ADMIN` must remain (`409`). |
| `GET` | `/staff/invitations` | `staff.manage` | Pending invitations (tokens are never returned). |
| `POST` | `/staff/invitations` | `staff.manage` + `canAssignRole` | `{ email, fullName?, role: EDITOR|ADMIN|SUPER_ADMIN }`; e-mails a single-use 72 h link; `409` if the e-mail is already an account; `503` if the mail was not accepted (nothing is stored). |
| `DELETE` | `/staff/invitations/:id` | `staff.manage` | `{ revoked }` |
| `GET` | `/audit-logs?page&pageSize&action&actorId&entityType&q` | `audit.read` | Append-only audit trail (metadata masked). |

`PrincipalDto = { id, fullName, role, status, phone (local format or null), email, mfaEnabled, sessionKind: STUDENT|STAFF }`.
Roles and permissions: `packages/shared` (`ROLE_PERMISSIONS`, `hasPermission`, `canAssignRole`).

## Phase 2 — Catalog, enrolment, progress and reviews

### Public (no session)

| Method | Path | Notes |
| --- | --- | --- |
| `GET` | `/catalog` | `CatalogDto { majors: MajorDto[], courses: CourseDto[] }` — every **active** major with its categories (each with `courseCount`) and every **published** course. Drafts, archived courses and inactive majors are never included. |
| `GET` | `/search?q=…` | Catalog search. `q` shorter than 2 characters → `200` with `[]`. |
| `GET` | `/courses/:id` | `CourseDto`. Only published courses for the public; a staff session with `content.read` may read drafts. `404` otherwise. |
| `GET` | `/courses/:id/reviews?page&pageSize` | **Approved** reviews only (`ReviewDto[]` + `meta`). |

`CourseDto = { id, majorId, catId, title, hours, instructor, instructorBio, provider, certificate, platform, link, hasLink, art, intro, outcomes[], audience[], price, status, publishedAt, ratingAvg, ratingCount, studentCount, enrollment? }`.
`ratingAvg` / `ratingCount` aggregate **approved** reviews only; `studentCount` counts active enrolments; `enrollment = { status, progressPct }` is present only for a signed-in student in `GET /courses/:id`.

**Roomit link privacy (content update 2026-12-31).** `link` — the course's Roomit classroom URL — is empty in
every public response (`/catalog`, `/search`, anonymous `/courses/:id`, `/auto-topics`). It is filled only for
(a) staff responses (`/content/courses`, staff reads of `/courses/:id`) and (b) the signed-in learner's own
`ACTIVE`/`COMPLETED` enrolment (`/courses/:id`, `/me/enrollments`). In both cases the link must also pass the
deployment's host allow-list `ROOMIT_ALLOWED_HOSTS` (legacy data is not trusted on read). `hasLink` tells
everyone whether a link is stored (the UI shows «به‌زودی» until it is) without ever carrying the URL.

### Student (session kind `STUDENT` unless noted)

| Method | Path | Body | Response `data` / errors |
| --- | --- | --- | --- |
| `POST` | `/courses/:id/enroll` | `{}` | `EnrollmentDto`. Idempotent for an active enrolment. `402 PAYMENT_REQUIRED` for a priced course (free courses enrol directly; paid courses wait for checkout in Phase 5). |
| `DELETE` | `/me/enrollments/:courseId` | – | `{ cancelled }`. A `PAYMENT`-source enrolment cannot be cancelled here (`409`). |
| `GET` | `/courses/:id/classroom` | – | `ClassroomDto { courseId, platform, url }` — the enrolled learner's way into the online class (Roomit). Requires an **ACTIVE or COMPLETED** enrolment (`403` otherwise, e.g. after cancelling); `404` for unknown/unpublished courses; staff sessions are refused (`403`, student route). `url` is `null` until staff store the link (UI: «به‌زودی»), and `null` too when a stored link does not pass `ROOMIT_ALLOWED_HOSTS`. |
| `GET` | `/me/enrollments` | – | `EnrollmentDto[]` (any session kind) with nested `items: CourseItemProgressDto[]`. |
| `GET` | `/me/overview` | – | `OverviewDto { enrollments, completed, avgProgress, reviews, pendingReviews, recent[] }`. |
| `PUT` | `/me/items/:itemId/progress` | `{ positionSec }` (0…72 000) | `{ progressPct, completed, itemCompleted }`. Must be enrolled in the item's course (`403`). **The server decides completion** (see Phase 3 below for the presence rule): position is clamped to `durationSec + 15`, an item completes only when the reported position is credible (`≤ durationSec + 60`) **and** `≥ 90 %` of the duration; `completedAt` is permanent. An enrolment becomes `COMPLETED` when every published item is completed. |
| `POST` | `/courses/:id/reviews` | `{ rating: 1…5, comment: 5…1000 }` | `ReviewDto`. Only enrolled students; one review per student and course (re-submitting edits it); every submission is `PENDING` until moderated; `429` above 10 submissions/hour. |
| `GET` | `/me/reviews` | – | `ReviewDto[]` of the caller (any session kind) with `courseTitle`, `status`, `rejectReason`. |
| `DELETE` | `/me/reviews/:courseId` | – | `{ deleted }` — deletes the caller's review **for that course**. |

### Content management (staff session, permission `content.manage`)

| Method | Path | Body | Notes |
| --- | --- | --- | --- |
| `GET` | `/content/majors` | – | `MajorDto[]` including inactive majors. |
| `POST` / `PATCH` / `DELETE` | `/content/majors[:id]` | `MajorUpsertInput` (`id` slug, `title`, `en?`, `icon?`, `desc?`, `sortOrder?`, `isActive?`) / `MajorUpdateInput` (partial) | `409` duplicate id; delete only when it has no courses (`409` otherwise); empty categories cascade. |
| `POST` / `PATCH` / `DELETE` | `/content/categories[:id]` (`id = <majorId>.<slug>`) | `CategoryUpsertInput { majorId, slug, title, desc?, sortOrder?, isActive? }` / partial | Parent and slug are immutable (ignored on update). |
| `GET` | `/content/courses?page&pageSize&q&status&majorId&categoryId` | – | `CourseDto[]` + `meta`, **all** statuses. |
| `GET` | `/content/courses/:id` | – | `CourseDto` incl. drafts. |
| `POST` | `/content/courses` | `CourseUpsertInput` | Creates (defaults: price `0`, `DRAFT`). `404` unknown major/category, `409` duplicate id. |
| `PATCH` | `/content/courses/:id` | `CourseUpdateInput` (partial; `id` ignored, `majorId`/`catId` re-parent the course) | `publishedAt` is set on the first publication and kept forever. |
| `DELETE` | `/content/courses/:id` | – | `409` when the course has enrolments. |
| `GET` / `PUT` | `/content/courses/:id/items` | `{ items: CourseItemInput[] }` (`id?` = keep/update an existing item, `title` 2…160, `kind?` VIDEO|SESSION|FILE|QUIZ, `durationSec?` ≤ 72 000, `externalUrl?`, `isPublished?`) | `PUT` replaces the whole list atomically (keep/update/delete/add; item ids must belong to the course → `404`). |
| `DELETE` | `/content/items/:id` | – | Deletes one item. |

Update schemas never apply defaults: omitting `sortOrder` in a `PATCH` keeps the stored order.

### Enrolment and review administration

| Method | Path | Permission | Notes |
| --- | --- | --- | --- |
| `GET` | `/admin/enrollments?page&pageSize&q&courseId&userId&status` | `enrollments.manage` | `EnrollmentDto[]` + `meta`. |
| `POST` | `/admin/enrollments` | `enrollments.manage` | `{ userId, courseId }` manual enrolment (source `MANUAL`, bypasses the price gate). |
| `PATCH` | `/admin/enrollments/:id` | `enrollments.manage` | `{ status: ACTIVE|COMPLETED|CANCELLED }`. |
| `GET` | `/admin/reviews?page&pageSize&q&status&courseId` | `reviews.moderate` | `ReviewDto[]` + `meta`. |
| `PATCH` | `/admin/reviews/:id` | `reviews.moderate` | `{ status: APPROVED|REJECTED, reason? }` — `REJECTED` requires a reason (`400`). |

`EnrollmentDto = { id, courseId, course: CourseDto, status, source: MANUAL|ROOMIT|PAYMENT, progressPct, enrolledAt, completedAt, lastActivityAt, items }`; `ReviewDto = { id, courseId, courseTitle?, userName, rating, comment, status, rejectReason, createdAt }`.

## Phase 3 — SpotPlayer: hosted video, licences, lessons

SpotPlayer integration follows the official API (https://spotplayer.ir/help/api): licences are created
with `POST {SPOTPLAYER_PANEL_URL}/license/edit/` (headers `$API`, `$LEVEL: -1`), edited on
`/license/edit/$LID`, and the web player (`app-api.js`) refreshes its session cookie through a route on
**our** origin that forwards the `X` cookie to `https://app.spotplayer.ir/` with a HEAD request.
`SPOTPLAYER_PROVIDER=mock` (development/tests) never contacts SpotPlayer and issues clearly fake licences;
production refuses it.

| Method | Path | Auth | Notes |
| --- | --- | --- | --- |
| `GET` | `/spotx` | public (rate limited per IP) | Cookie sync for the web player. Reads cookie `raderah_sp` (hex); a still-valid cookie (expiry embedded at chars 24–36) without `?f` → `204` without calling SpotPlayer; otherwise forwards `X` to app.spotplayer.ir and sets the fresh `raderah_sp` (`Secure` in production, `SameSite=Lax`, **not** HttpOnly — the player script must read it). Malformed value → `400` + cleared cookie; SpotPlayer unreachable or mock provider → `503 SERVICE_UNAVAILABLE` (never a fake cookie). |
| `GET` | `/me/courses/:courseId/lessons` | student, enrolled & active | `LessonsDto { course, enrollment: { id, status, progressPct }, licence: { status, key, courseIds } \| null, items[] }`. Opening the page retries a `PENDING`/`FAILED` licence (2 min back-off). The licence **key** is included only while `ACTIVE`; the page is closed (`403`) when the enrolment is cancelled. |
| `PUT` | `/me/items/:itemId/progress` | enrolled | Progress is a **presence heartbeat**: the server credits at most the time since the previous report (gap capped at 60 s, plus a one-off 15 s grace) — a page that stays open and keeps reporting earns time, a long pause earns nothing, and a "watched to the end" claim posted at once is capped. Timed items complete at 90 %; items without a duration (file/quiz/external link) complete on the first report. |
| `GET` | `/admin/spot-licences?page&pageSize&status&userId&courseId&q` | `licenses.manage` | `SpotLicenceDto[]` + `meta` — never contains the key. |
| `POST` | `/admin/spot-licences/:id/revoke` | `licenses.manage` | `{ reason? }` → blocks every device at SpotPlayer (`device: {p0…p6: 0}`) and marks `REVOKED`. If SpotPlayer rejects the edit the row **stays `ACTIVE`** with `lastError` — a revocation that did not happen is never claimed. |
| `POST` | `/admin/spot-licences/:id/restore` | `licenses.manage` | Web-player devices allowed again (`{p6: SPOTPLAYER_WEB_DEVICES}`) → `ACTIVE`. |
| `POST` | `/admin/spot-licences/:id/retry` | `licenses.manage` | Re-issues a `PENDING`/`FAILED` licence immediately. |

Licence lifecycle is tied to enrolment: enrolling (free, manual or paid) in a course with `spotCourseIds`
issues a licence best-effort (a SpotPlayer failure never blocks the enrolment); cancelling the enrolment,
a staff `CANCELLED` status or a suspended account blocks it; re-activation restores it. Licence keys are
sealed at rest (`FieldCipher`) and audited (`spot.licence_issued|failed|revoked|restored`).

Content management (Phase 3 additions): `CourseDto.spotCourseIds`, `CourseItemInput.spotItemId` (VIDEO
only, else `400`), `CourseItemDto.spotItemId / externalUrl`; `GET /content/courses/:id/items` returns the
plain array (all items, published or not).

## Phase 4 — Files library, object storage and articles CMS

Three storage back-ends behind one contract (`StorageService`): an S3-compatible service
(`STORAGE_DRIVER=s3`, required in production), a **local directory** driver (`local`, for development on a
machine without an object store — `STORAGE_LOCAL_DIR`; refused in production) and an in-memory driver for
tests (refused in production). Files are either **stored** by us (uploaded bytes) or **external** links
(`externalUrl`). The four real magazine articles of the approved design live in `articles` (seeded verbatim,
published) and are managed through the CMS below. **The four real educational packages** (ZIP article bundles,
`apps/api/prisma/seed/educational-files/`) are seeded as stored `files` rows through the same storage service
and downloaded through `GET /files/:id/download` like any upload — byte-for-byte the originals (`sha256`
registered in `prisma/seed/reference-files.ts` and verified before storing).

| Method | Path | Auth | Notes |
| --- | --- | --- | --- |
| `GET` | `/files?page&pageSize&q&category` | public | `FileDto[]` + `meta`. Public list for everyone; `FileDto` never exposes `storageKey`/`sha256` (`external: true` marks a link to another site). |
| `GET` | `/files/:id/download` | public; `RESTRICTED` files need a student session | `PUBLIC` → `302` to a short-lived signed URL (`DOWNLOAD_LINK_SECONDS`, default 10 min, `response-content-disposition` set) for stored files or to `externalUrl` for external ones; the memory driver streams the bytes with `Content-Disposition: attachment`. `RESTRICTED` files require an **active or completed enrolment** of the signed-in student in `courseId` (staff sessions do not count): otherwise `403`. Every successful resolution increments `downloadCount`. `404` for unknown ids. |
| `POST` | `/files/upload?title&description&category&format&fileName&visibility&courseId` | `content.manage` | **Raw binary body** (any `Content-Type`), metadata in the query string, hard limit `UPLOAD_MAX_MB` (25 MB) enforced by `express.raw` before the body is read (→ `413`). The file name's extension must be in the allow-list (PDF, ZIP, Word, PowerPoint, Excel, PNG/JPEG/WebP, MP3, MP4 — MIME type and display format are derived from it, never trusted from the client) else `415 UNSUPPORTED_MEDIA_TYPE`. `RESTRICTED` without `courseId` → `400`. Stored under a content-addressed key `uploads/<sha256[0:2]>/<sha256>.<ext>`; if the DB insert fails the object is removed again — unless another row already uses the same key. |
| `POST` | `/files` | `content.manage` | Create an **external** file: `{ title, category, format, externalUrl (http/https only), description?, sizeBytes?, mimeType?, visibility?, courseId? }` → `FileDto`. |
| `PATCH` | `/files/:id` | `content.manage` | Partial body of the external-create schema (all optional) → `FileDto`. |
| `DELETE` | `/files/:id` | `content.manage` | `{ deleted: true }`; the stored object is deleted only when no other file row references its key. |
| `GET` | `/articles?page&pageSize&q&category&status` | public (`status` only for staff) | `ArticleDto[]` + `meta`, ordered by `sortOrder`, then publication date. The public sees `PUBLISHED` only; a staff session gets drafts/archived too and may filter by `status`. List items carry **no body** (`body: ""`) to keep the payload small. |
| `GET` | `/articles/:id` | public | Full `ArticleDto` (with `body` Markdown, `wordCount`, `readingMinutes`). Public reads are for published articles only and count a view (`viewCount`); staff may read drafts without counting. `404` for unknown/unpublished. |
| `POST` / `PATCH` / `DELETE` | `/articles[/:id]` | `content.manage` | `articleUpsertSchema` (`id` slug, title ≥ 3, intro ≥ 10, body 20–200 000 chars, category, optional kicker/covers/author/tags/widget/schematic/`relatedId`/`sortOrder`/`status`); `PATCH` takes the same fields partially. Bodies are stored as Markdown and rendered on the client without raw HTML. Deleting an article referenced by another article's `relatedId` is refused. |

The web app reads `GET /files` and `GET /articles` through `src/lib/store.tsx` (`refreshLibrary`) and fetches
the article body with `GET /articles/:id` when a reader opens an article; the admin panel's "فایل‌ها" and
"مقالات" tabs call the staff routes above (upload uses `uploadRaw` with the browser `File`'s bytes).

## Content update 2026-12-31 — «دوره‌های تخصصی خودرو» (automotive topics)

The topics of the home page's automotive section and `/auto` live in `auto_topics` (staff-managed). A topic
opens a course only while its linked course is visible (published, active parents); otherwise the site shows
«به‌زودی».

| Method | Path | Auth | Notes |
| --- | --- | --- | --- |
| `GET` | `/auto-topics` | public | `AutoTopicDto[]` — active topics in `sortOrder` order. `course = { id, title, majorId, catId, hasLink }` only when the linked course is live, else `null`. |
| `GET` | `/content/auto-topics` | `content.read` | Every topic (inactive ones too) — the admin panel list. |
| `POST` | `/content/auto-topics` | `content.manage` | `autoTopicUpsertSchema { id (slug), title 2–80, desc? ≤ 400, sortOrder?, isActive?, courseId? }` → `AutoTopicDto`. `409` on an existing id, `404` for an unknown `courseId`. |
| `PATCH` | `/content/auto-topics/:id` | `content.manage` | Same fields partially; `courseId: null` unlinks the course (back to «به‌زودی»). |
| `DELETE` | `/content/auto-topics/:id` | `content.manage` | `{ deleted: true }`. |

## Phase 5 — wallet, orders, gateway payments and invoices

All money is integer **toman** on the server. The wallet balance is a cache of an append-only ledger
(`wallet_transactions`): every change is one ledger row written in the same transaction as the balance update under a
`FOR UPDATE` row lock, so the balance can never go below zero and every toman is accountable. Payments follow one rule:
**a payment is `PAID` only after the gateway's own verify call says so** — never because a callback parameter, a browser or a
status field claims it. The amount sent to the gateway is always the one the server stored (the order total or a validated
top-up), never a value taken from the request for orders or from the callback URL.

### Student routes (session kind `STUDENT`)

| Method | Path | Notes |
| --- | --- | --- |
| `GET` | `/me/wallet` | `WalletDto { balanceToman, updatedAt, recent[] }` (last 20 ledger rows). Opening the wallet grants the welcome bonus **once per account** if it was not granted yet (also for accounts created before Phase 5). Staff sessions → `403`. |
| `GET` | `/me/wallet/transactions?page&pageSize` | `WalletTransactionDto[]` + `meta`. |
| `POST` | `/me/orders` | `{ courseIds[] }` → `OrderDto`, `meta.reused`. Prices are frozen at creation (`items[]`), the order expires after 30 min; free courses are rejected (enrol directly), courses already owned are left out, unpublished courses → `409`. The same basket opened again while still open returns the open order. |
| `GET` | `/me/orders` · `GET /me/orders/:id` | Own orders (`404` for anyone else's). A `PAID` order whose enrolment is missing is delivered when its owner reads it. |
| `DELETE` | `/me/orders/:id` | Cancels an unpaid order. (A gateway payment that is verified later re-opens it — the money is honoured.) |
| `POST` | `/me/orders/:id/pay` | Pays the whole order with the wallet balance in one transaction (debit → `PAID` → invoice); then enrolls the learner. Insufficient balance → `402` with `{ balanceToman, shortfallToman }`. Idempotent: a paid order debits nothing again. |
| `GET` | `/me/invoices` · `GET /me/invoices/:id` | `InvoiceDto` — issued once per successful payment (sequential numbers from a Postgres sequence). |
| `GET` | `/payments/config` | **public**: `{ provider, sandbox, minTopupToman, maxTopupToman, welcomeBonusToman }` — what the client needs to show the right buttons (no secrets). |
| `POST` | `/payments` | `{ purpose: "WALLET_TOPUP", amountToman }` or `{ purpose: "ORDER", orderId }` (+ optional `gateway`). Returns `PaymentInitiatedDto { payment, payUrl }` — the client redirects to `payUrl`. Limits: min/max top-up from settings; per-user initiation rate limit; `409`/`410` for paid / expired orders; gateway refusal → `503` and the payment is recorded `FAILED`. |
| `GET` | `/payments` · `GET /payments/:id` | Own payments (the result page reads this after the redirect). `authority` and `gatewayOrderId` are never exposed. |
| `POST` | `/payments/:id/check` | "بررسی وضعیت": asks the gateway now for an open payment (rate limited). |
| `GET`/`POST` | `/payments/callback/:gateway` | **public** (server-to-server; Origin-exempt, rate limited per IP). Locates the payment by the gateway's reference, **then verifies with the gateway** and redirects (302) to the SPA result page (`/#/pay/result?p=<id>`; unknown/mismatched reference → `…?error=notfound`). |

### Administration (staff; `finance.read` / `finance.manage`)

| Method | Path | Notes |
| --- | --- | --- |
| `GET` | `/admin/orders?status&page&pageSize` · `GET /admin/payments?status&gateway&page&pageSize` | Lists with the owner `userId` (`finance.read`). |
| `POST` | `/admin/payments/:id/check` | Forces a gateway verification (`finance.manage`). |
| `POST` | `/admin/orders/:id/refund` | `{ method: "WALLET" \| "MANUAL", note }` → order `REFUNDED`. `WALLET` credits the total back as one `REFUND` ledger row; `MANUAL` only records a refund made outside the system (no money is ever claimed to have moved). Enrolments that came from this purchase (`source PAYMENT`) are cancelled through the learning service, so hosted-video licences are blocked too. |
| `POST` | `/admin/users/:userId/wallet/adjust` | `{ deltaToman (≠ 0, signed), reason }` — manual credit/debit, audited; cannot overdraw (`402`). |

**Reconciliation** (every API instance, every 60 s): open payments aged 1–30 min are re-verified with the gateway (a learner
who closed the tab before the redirect still gets what they paid for; a gateway that cannot be reached leaves the payment
open — it is never declared failed on a network error), unpaid orders past their TTL are cancelled, and paid orders whose
courses were not delivered are completed. All three steps are idempotent (row locks + status re-check).

### Administration panel (Phase 6 additions)

| Method | Path | Permission | Notes |
| --- | --- | --- | --- |
| `GET` | `/settings` | public | Public setting values (site name/tagline/contacts, payment limits, welcome bonus). Registered keys only; a key whose row is missing answers with its registered default. |
| `GET` | `/admin/settings` | `settings.read` | Every registered key with its current value (defaults for keys never written), `group`, `label`, `isPublic` and an editor `kind`. |
| `PATCH` | `/admin/settings` | `settings.manage` | `{ key, value }` — validated on the server by the key's registered zod schema (→ `400`), unknown keys → `400`; audited as `settings.updated`. Only `SUPER_ADMIN` has `settings.manage`. The service cache is dropped so the new value applies immediately. |
| `GET` | `/admin/stats` | `users.read` | `AdminStatsDto`: counts and totals for the overview (users, courses, enrolments, pending reviews, paid orders + revenue, pending payments, wallet balances, invoices, files, articles) — no personal data. |
| `GET` | `/admin/enrollments` · `POST /admin/enrollments` · `PATCH /admin/enrollments/:id` | `enrollments.manage` | (Phase 2) used by the "ثبت‌نام‌ها" tab. |
| `GET` | `/admin/spot-licences` · `POST /admin/spot-licences/:id/revoke\|restore\|retry` | `licenses.manage` | (Phase 3) used by the "مجوزهای پخش" tab. |
| `GET` | `/admin/orders` · `GET /admin/payments` | `finance.read` | Lists now include the learner's `userName` next to `userId`. |
| `GET` | `/files/:id/detail` | `content.read` | `FileDto` + `externalUrl` — the public DTO never carries the link; the admin panel uses it to edit a linked file. |
| `GET` | `/audit-logs?action&actorId&entityType&q&page&pageSize` | `audit.read` | Read-only audit trail. |

The admin panel shows a tab only when the signed-in role has its permission (the API re-checks every route);
the overview counts come from `/admin/stats` and the pending lists from the same filtered endpoints.

**Payment lifecycle rules (Phase 8 review):** a payment is closed as failed only by the callback itself, by a status check,
or by the reconciler once the payment window has closed (`PAYMENT_TTL_MS` = 30 min) — an "unpaid" answer while the learner may still be
on the gateway page is *not* final. A **verified** payment may reopen a closed row (callback or check; the reconciler never does).
Only `PAID` orders are ever delivered — a refunded order cannot be re-opened through a still-`PAID` payment. A second verified payment
for an already-settled order returns to the wallet as `TOPUP` with its own `TOPUP` invoice and a notification. Reading another user's
payment or invoice needs `finance.read`, triggering a gateway check needs `finance.manage` (others get `404`). IDPay's echoed amount
must match ours (rial = toman × 10) or the verdict is inconclusive.

Gateways (contracts in `billing/gateways.ts`): **ZarinPal v4** (`/pg/v4/payment/request.json`, `/pg/StartPay/{authority}`,
`/pg/v4/payment/verify.json`; toman, `currency: IRT`; `code 100` = verified, `101` = verified before) and **IDPay v1.1**
(`POST /payment`, `POST /payment/verify`; **rial = toman × 10**; `X-API-KEY`, `X-SANDBOX` only in sandbox; `status 100/101/200`
= paid, `10` = waiting for the bank → stays open). `PAYMENT_PROVIDER=fake` is a clearly fake gateway for development/tests
whose "bank page" (`/#/pay/fake`) ends in `GET /payments/fake/:authority/pay|cancel` → the real callback pipeline.

## Phase 7 — notifications, mail log and contact inbox

| Method | Path | Auth | Notes |
| --- | --- | --- | --- |
| `POST` | `/contact` | public (CSRF: Origin header) | The "ارتباط با ما" form: `{ name, email?, phone?, subject, body }` — at least one of e-mail / phone, Persian digits accepted. Rate limited per IP (5 / hour → `429` with `details.retryAfterSeconds`). Answers `{ accepted: true }` only after the row is stored. |
| `GET` | `/me/notifications?page&pageSize&unreadOnly` | STUDENT | Own notifications, newest first (`NotificationDto`: `kind`, `title`, `body`, `link`, `readAt`, `createdAt`). |
| `GET` | `/me/notifications/unread-count` | STUDENT | `{ unread }` — the header badge (polled every 60 s / on navigation). |
| `POST` | `/me/notifications/:id/read` · `POST /me/notifications/read-all` | STUDENT | Only the owner's rows change: `{ read: boolean }` / `{ count }`. An unknown or foreign id changes nothing. |
| `GET` | `/admin/notifications?page&pageSize&kind` | `notifications.manage` | Every notification with `userId` + `userName`. |
| `POST` | `/admin/notifications` | `notifications.manage` | Broadcast `{ audience: ALL_STUDENTS | ENROLLED, courseId (ENROLLED), title, body, link? (in-app path only), email? }` → `{ recipients, emailed }`. Rows are written in chunks; e-mail is sent in the background. Audited (`notifications.broadcast` with audience, course, recipient count). |
| `GET` | `/admin/mail?page&pageSize&status` | `notifications.manage` | Delivery log: one row **per e-mail attempt** with the provider's verdict (`SENT` only when confirmed), `attempts`, `error`, `sentAt`; the recipient is always masked. |
| `GET` | `/admin/messages?page&pageSize&status&q` · `PATCH /admin/messages/:id` | `messages.manage` | Contact inbox (status `NEW` \| `READ` \| `ARCHIVED`; PATCH `{ status }` audited as `contact.message_status_changed`). |

Notifications are produced by business events, never by the client: welcome bonus (`WELCOME_BONUS`), a settled
gateway top-up (`PAYMENT_PAID`), a delivered order (`ORDER_DELIVERED`, once per order — the reconciliation repair
only announces when nothing was sent since the payment), a refund (`REFUND`, with the method), a review decision
(`REVIEW_DECIDED`, with the reason when rejected) and staff broadcasts (`ADMIN`). The row is stored in the request;
the e-mail goes out in the background and is logged by `sendFor`. Undelivered mail is retried every 5 minutes up to
`MAIL_MAX_ATTEMPTS = 3` (rows younger than 2 minutes are left alone). A notification failure never breaks the
payment or moderation it belongs to.

## Module map (filled in per phase)

- Phase 0: `config`, `prisma`, `settings`, `health`, `logging`, `common`.
- Phase 1: `crypto` (field cipher, TOTP), `ratelimit` (Redis), `sms`, `mail`, `audit`, `users`, `auth` (OTP, sessions, guards, MFA, invitations).
- Phase 2: `catalog` (public catalog/search/reviews, DTO mappers, aggregates), `content` (majors/categories/courses/items management), `learning` (enrolment, progress, reviews, administration).
- Phase 3: `spotplayer` (panel provider + mock, licence lifecycle, web-player cookie sync, licence administration).
- Phase 4: `storage` (S3 / memory object storage port), `library` (files, downloads with enrolment rules, articles CMS).
- Phase 5: `billing` (`gateways.ts` providers, `WalletService` ledger, `OrdersService` baskets + delivery, `PaymentsService` initiation / callback / settlement / reconciliation, `InvoiceService`).
- Phase 6: `settings` gets its HTTP surface; admin aggregates in `BillingAdminController`.
- Phase 7: `notifications` (`NotificationsService`: rows, background mail with delivery log + retry job, broadcasts; `ContactService`: public inbox). `BillingModule` and `LearningModule` import it for their event hooks.
