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

## 4. Phase 1 — identity and authentication

| Table | Purpose / invariants |
| --- | --- |
| `users` | `phone` (E.164, **sealed**, UNIQUE, nullable) · `email` (lowercase, **sealed**, UNIQUE) · `fullName` · `role` (`STUDENT|EDITOR|ADMIN|SUPER_ADMIN`) · `status` · `passwordHash` (argon2id, staff) · `mfaEnabled`, `mfaSecretEnc`, `mfaPendingSecretEnc` (sealed TOTP secrets) · `mfaLastCounter` (replay protection) · `failedLoginCount`, `lockedUntil`, `lastLoginAt`. Indexes on role/status/createdAt. |
| `otp_requests` | `phone` (sealed) · `codeHmac` `CHAR(64)` (HMAC, never the code) · `expiresAt` · `consumedAt` · `attempts`. Index `(phone, createdAt)`. |
| `sessions` | `tokenHash` UNIQUE (SHA-256 of the cookie token) · `csrfHash` · `kind` (`STUDENT|STAFF`) · `ip`, `userAgent` · `lastSeenAt`, `expiresAt`, `revokedAt`, `revokeReason`. `ON DELETE CASCADE` from `users`. |
| `mfa_challenges` | Short-lived tickets after password / invitation: `purpose` (`LOGIN|ENROLL`), `tokenHash` UNIQUE, `attempts`, `expiresAt`, `consumedAt`. |
| `mfa_recovery_codes` | `codeHash` (SHA-256), `usedAt`; UNIQUE `(userId, codeHash)`. |
| `staff_invitations` | `email` (sealed) · `role` · `tokenHash` UNIQUE · `invitedById` · `expiresAt` · `usedAt` (single use). |
| `audit_logs` | Append-only: `actorId` (`SET NULL`), `action`, `entityType/entityId`, masked `metadata` JSON, `ip`, `userAgent`, `requestId`. |

Deterministic encryption keeps equality lookups (log in by phone, unique e-mail) working on sealed columns:
the same plaintext always yields the same ciphertext for a key, so a **key rotation needs a data migration**
(re-seal every value) — planned as a documented script before launch (Phase 10).

Migrations: `20261229221604_init_foundation`, `20261229225149_auth_identity`, `20261229225242_mfa_challenge_purpose`.

## 4a. Phase 2 — catalog, learning and reviews

| Table | Purpose / invariants |
| --- | --- |
| `majors` | Engineering majors (`id` slug PK, `title`, `en_title`, `icon`, `desc`, `sortOrder`, `isActive`). Inactive majors and their content disappear from the public catalog. |
| `categories` | Specialisations under a major: `id = "<majorId>.<slug>"`, UNIQUE `(majorId, slug)`, `sortOrder`, `isActive`. Parent and slug are immutable. |
| `courses` | `id` slug PK · `categoryId` (+ denormalised `majorId`) · `title`, descriptive columns, `link`, `art` (GENERIC/ELECTRICAL/PROPULSION), `price` (Rial, ≥ 0, CHECK), `status` (`DRAFT|PUBLISHED|ARCHIVED`), `publishedAt` (set once, kept forever), `sortOrder`, `spotCourseIds` (reserved for Phase 3). Indexes `(categoryId, status, sortOrder)` and `(majorId, status)`. Cannot be deleted while enrolments exist (application rule). |
| `course_items` | Lessons inside a course: `kind` (`VIDEO|SESSION|FILE|QUIZ`), `durationSec` (CHECK ≥ 0), `externalUrl`, `isPublished`, `sortOrder` (UNIQUE per course — the list is replaced atomically), `spotItemId` (Phase 3). |
| `enrollments` | UNIQUE `(userId, courseId)` · `status` (`ACTIVE|COMPLETED|CANCELLED`) · `source` (`MANUAL|ROOMIT|PAYMENT`) · `progressPct` (0…100, CHECK; **server-computed**) · `enrolledAt`, `completedAt`, `lastActivityAt`. |
| `course_item_progress` | UNIQUE `(userId, itemId)` · `positionSec` / `maxPosition` (CHECK ≥ 0) · `completedAt` (permanent). `ON DELETE CASCADE` from users and items. |
| `reviews` | UNIQUE `(userId, courseId)` (one review per student and course) · `rating` 1…5 (CHECK) · `comment` 5…1000 chars (CHECK) · `status` (`PENDING|APPROVED|REJECTED`) · `moderatedById/At`, `rejectReason`. Public lists and ratings use **approved** rows only. |

Business rules enforced in the service layer and covered by tests: only published courses are visible/enrolable;
priced courses do not enrol without a payment (until Phase 5); an item completes only when the reported position
is credible (≤ duration + 60 s) **and** ≥ 90 % of the duration; an enrolment completes when all published items are
complete; every review submission starts as `PENDING`.

Migrations: `20261230000835_catalog_enrollment_reviews`, `20261230001000_integrity_constraints`
(CHECK constraints `reviews_rating_range`, `reviews_comment_length`, `enrollments_progress_range`,
`courses_price_non_negative`, `course_items_duration_non_negative`, `course_item_progress_non_negative` — hand-written
SQL, invisible to `prisma migrate diff`), `20261230001100_course_timestamps`.

Seeds: `prisma/seed/reference-catalog.ts` holds the approved catalog verbatim (7 majors, 33 categories, the two
published courses) and is inserted by both seed modes; `seedDemoContent` adds (development only) three demo items
per course, enrolments and one approved + one pending review for the demo student.

## 4b. Phase 3 — SpotPlayer licences and presence-based progress

| Table | Purpose / invariants |
| --- | --- |
| `spot_licences` | One SpotPlayer licence per enrolment: UNIQUE `(userId, courseId, enrollmentId)` · `status` (`PENDING|ACTIVE|FAILED|REVOKED`) · `remoteId` (SpotPlayer `_id`) · `keyEnc` (**sealed** licence key, readable only for its owner while `ACTIVE`) · `url` · `payload` (our reference echoed by SpotPlayer) · `lastError` · `attempts` · `issuedAt`, `revokedAt`. `ON DELETE CASCADE` from users, courses and enrolments. |
| `course_item_progress` (Phase 3 columns) | `openedAt` (first open) · `accumulatedSec` (credited presence time: gaps between consecutive reports, each capped at 60 s) · `lastReportAt`. The ceiling for a credible position is `accumulatedSec + 15`. |

Migrations: `20261230093000_spotplayer_licences`, `20261230093100_spot_licence_updated_default`,
`20261230100000_progress_accumulated`. Losing `FIELD_ENCRYPTION_KEY` also makes licence keys unreadable
(`forKey` then fails closed: the learner page reports the licence as unavailable instead of showing a wrong key).

## 4c. Phase 4 — files and articles

| Table | Purpose / invariants |
| --- | --- |
| `files` | The learning files library. Either **stored by us** (`storageKey` = content-addressed object key `uploads/<sha256[0:2]>/<sha256>.<ext>`, with `sha256` and `sizeBytes`) or an **external link** (`externalUrl`, http/https only). `visibility` (`PUBLIC` \| `RESTRICTED`; restricted rows carry the `courseId` whose active enrolment is required to download) · `fileName`, `mimeType`, `format` (display label derived from the file extension on the server) · `downloadCount` · `createdBy`. Identical uploads intentionally share one object: an object is deleted only when the last row referencing its key is gone (application-level rule). CHECK `files_size_non_negative`. |
| `articles` | The magazine ("مجلهٔ مهندسی") CMS: `id` (slug) · `title`, `intro`, `body` (Markdown, 20–200 000 chars) · `category`, `kicker`, cover fields (`cover`, `coverSmall`, `coverAlt`, `coverCaption`) · `author`, `authorRole` · `publishedAt` (null while `DRAFT`) · `tags[]` · `widget`/`schematic`/`relatedId` (approved interactive widgets, schematics and "related article" links of the design; `relatedId` must name an existing article) · `sortOrder` · `status` (`DRAFT` \| `PUBLISHED` \| `ARCHIVED`) · `viewCount` (incremented by public reads only) · `createdBy`. Indexes `(status, sortOrder)` and `(category)`. CHECK `articles_body_length`. An article referenced by another article's `relatedId` cannot be deleted (`409`). |

Migrations: `20261230110000_files_articles` (tables + CHECKs) and `20261230110100_files_articles_updated_default`
(DB default for `updatedAt`, required by `@updatedAt` to avoid drift). The four real articles of the approved
design are part of the reference seed (`prisma/seed/reference-articles.ts`, generated from the approved
content in `src/lib/articles.ts` by `scripts/gen-reference-articles.mjs`) — text, covers and widgets
preserved verbatim. Like every reference row they are **inserted only when missing**: a re-seed never
overwrites an article, so edits made in the CMS survive; to restore the original text, delete the article
and re-seed.

Object storage itself (S3-compatible: Garage, ArvanCloud, Liara, …) lives **outside** PostgreSQL: the
database stores only the key and metadata. Backup therefore needs both (see §7).

**The four real educational packages (content update 2026-12-31)** are `files` rows too
(`prisma/seed/reference-files.ts`): ids `ref-starter-no-crank`, `ref-clutch-slip`, `ref-torque-vs-power`,
`ref-why-12-volts` — `format ZIP`, `category خودرو`, `visibility PUBLIC`, content-addressed
`storageKey uploads/<sha256[0:2]>/<sha256>.zip`. The seed stores the bundled bytes through `StorageService`
first and inserts the row second; it inserts once (by id) and never overwrites staff edits. A re-seed only
puts the bytes back when the object is missing from the storage backend (`objectsRestored`). With the
in-memory driver the rows are **not** created (the objects could not survive the seeding process) — use
`local` or `s3`.

## 4f. Content update 2026-12-31 — `auto_topics`

| `auto_topics` | The «دوره‌های تخصصی خودرو» topics (home page section and `/auto`), managed from the admin panel. `id` (slug, PK) · `title` (≤ 80) · `desc` (≤ 400) · `sortOrder` · `isActive` (hidden from the public list when false) · `courseId` (nullable FK → `courses`, `ON DELETE SET NULL`: deleting a course only unlinks the topic). `updatedAt` carries a DB default (`@updatedAt` needs it to avoid drift). Index `(sortOrder)`. |

Migration `20261231130000_content_update_auto_topics_files` is additive only: creates `auto_topics`, replaces
the `site.contactEmail` setting **only where it still holds the old default** `hello@raderah.ir` (a
customised value is left as it is), and inserts the «سایر حوزه‌های مرتبط» reference branches under
`elec` and `comp` with `ON CONFLICT DO NOTHING` (skipped when the major does not exist).

## 4d. Phase 5 — wallet ledger, orders, payments, invoices

| Table | Purpose / invariants |
| --- | --- |
| `wallets` | One per student (`userId` UNIQUE). `balanceToman` is a cache of the ledger — CHECK `>= 0`; always updated together with a ledger row under a row lock. |
| `wallet_transactions` | Append-only ledger: `kind` (`WELCOME_BONUS` \| `TOPUP` \| `PURCHASE` \| `REFUND` \| `ADJUSTMENT`), signed `amountToman`, `balanceAfterToman`, optional `orderId` / `paymentId` / `createdBy`. CHECK: amount ≠ 0, balance ≥ 0, credits for bonus/top-up/refund, debits for purchases (adjustments either way). **Partial unique index** `wallet_transactions_welcome_bonus_once (userId) WHERE kind = 'WELCOME_BONUS'` — the bonus can exist once per account. |
| `orders` | Basket of courses: `items` (JSONB array of `{ courseId, title, priceToman }` frozen at creation; CHECK: non-empty array, `totalToman > 0`), `status` (`PENDING` \| `PAID` \| `CANCELLED` \| `REFUNDED`; CHECK: a `PENDING`/`CANCELLED` order has no `paidWith`), `paidWith` (`WALLET` \| `ZARINPAL` \| `IDPAY`), `expiresAt` (30 min). |
| `payments` | One row per gateway attempt: `purpose` (`WALLET_TOPUP` \| `ORDER`, CHECK consistent with `orderId`), `amountToman` (CHECK `> 0`), `gateway`, `status` (`PENDING` \| `PAID` \| `FAILED`), `authority` UNIQUE (ZarinPal authority / IDPay id), `gatewayOrderId` UNIQUE (our reference echoed on the callback), `reference` (gateway's `ref_id` / `track_id` after verification), `failureReason`, timestamps. |
| `invoices` | Issued once per successful payment: `no` (sequential, **global sequence `invoice_no_seq`**, value taken with `nextval()` inside the issuing transaction — never a column default, so the schema diff stays clean), `kind` (`PURCHASE` \| `TOPUP`, CHECK: purchases carry a non-empty `items` array), sealed `buyerPhoneEnc`. FK to orders/payments `ON DELETE SET NULL`, to users `CASCADE`. |

Migration: `20261230120000_billing` (6 enums, 5 tables, 1 sequence, CHECK constraints, FKs with cascade, indexes). Every
money path runs in one interactive transaction with `SELECT … FOR UPDATE` on the row it changes (wallet, order, payment);
concurrent callbacks, reconcile ticks and manual checks therefore settle a payment exactly once.

## 4e. Phase 7 — notifications, mail log, contact messages

| Table | Purpose / invariants |
| --- | --- |
| `notifications` | One row per (user, event). `kind` (`PAYMENT_PAID` \| `ORDER_DELIVERED` \| `REVIEW_DECIDED` \| `REFUND` \| `WELCOME_BONUS` \| `ADMIN`), `title` (160), `body` (1000), `link` (in-app path or null), `readAt` (null = unread). FK to users `CASCADE`; index `(userId, readAt)` for the unread badge and list. |
| `mail_logs` | **One row per e-mail attempt** for a notification: `toEnc` (sealed recipient), `subject`, `status` (`PENDING` \| `SENT` \| `FAILED`), `attempts`, `error`, `sentAt`. CHECKs: a `SENT` row has `sentAt`, a `FAILED` row has an `error`. `SENT` is written only from the provider's confirmation. FK to notifications `ON DELETE SET NULL`, to users `CASCADE`; index `(status, updatedAt)` for the retry job. |
| `contact_messages` | Public "ارتباط با ما" submissions: `name`, sealed `emailEnc` / `phoneEnc` (E.164; CHECK: at least one), `subject`, `body` (CHECK 10–4000), `status` (`NEW` \| `READ` \| `ARCHIVED`), `readAt`, `ip`, `userAgent`. |

Migration: `20261230130000_notifications` (3 enums, 3 tables, CHECK constraints, FKs, indexes). `20261230140000_security_review` adds
`spot_licences.revokeReason` (`enrolment` \| `staff` \| `suspension` — only an enrolment revocation is undone automatically when the
learner re-enrols) and the `wallet_transactions_append_only` trigger: ledger rows can be added, never changed or removed (corrections are
reversing entries; an account with a ledger cannot be deleted — suspend it). No speculative tables:
every column here is read by the notifications UI, the mail retry job or the inbox.

## 5. Transactions

`PrismaService.transaction(fn, { isolationLevel, timeout, maxWait })` runs an interactive transaction
(default `READ COMMITTED`, 15 s, retried once on serialization failure/deadlock). Business operations that
touch several rows (orders, payments, wallet ledger, enrollments) **must** use it so they are atomic and
race-free; row locks (`SELECT … FOR UPDATE` via `$queryRaw`) protect balances and counters.

Statement timeout 30 s (`DATABASE_STATEMENT_TIMEOUT_MS`), query timeout 60 s.

## 6. Seeds

- `npm run db:seed` (`prisma db seed`) runs `prisma/seed.ts` in `development` mode: settings defaults,
  reference content (approved public content) and **one demo student** (`09120000001`, "دانش‌آموز نمونه").
  Staff accounts are never seeded: the first admin is created with `npm run admin:invite` (invitation link).
- `SEED_MODE=production` inserts **reference content and settings only** — never demo users. With
  `NODE_ENV=production` any other mode is refused.
- Always idempotent (insert when missing by natural key; existing rows are never overwritten); CI verifies
  both modes on fresh databases.
- Content update 2026-12-31: the seed also inserts the automotive topics (`auto_topics`, 9 reference rows) and
  the **four educational packages** (`seedReferenceFiles`: rows + bytes in the configured object storage;
  skipped with the in-memory driver). `scripts/deploy.sh` runs the production seed after every migration
  step, so new reference content reaches a deployment without a manual step.

## 7. Backup and restore

See `docs/backup-and-recovery.md` (`scripts/backup.sh`, `scripts/restore.sh`).
