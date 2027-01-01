# Content update — 2026-12-31 (full-stack enhancement, UI/UX update and project bundle)

Implementation report for the request "RadeRah V2 — complete full-stack enhancement, UI/UX update and project
bundle delivery". The technical foundation is `main` (2d7ca5a) of `ayysana/RadeRahV2`; the preview site
(https://raderah-preview-3i30.zai-ai.site/) served only as the visual reference — and since `src/` already is the
approved port of that design (palette, Vazirmatn/Lalezar typography, layout), no visual system was replaced: the
work is content wiring, functional states and the backend that serves them. Branch: `feature/content-roomit-files`
(based on `main`; nothing pushed, nothing deployed).

## 1. Summary of completed changes

| # | Request | What was done |
| - | --- | --- |
| A | «معرفی رشته‌ها» keeps its title and shows «به‌زودی» | Already in the approved design (home section + `/seminars` page with `SoonBadge`); verified, unchanged. |
| B | Specialised courses organised by major for the mathematics-and-physics track | Tree major → branch → course served from the database (`/api/v1/catalog`), `/#/courses/:major/:branch/:course`. The three required majors exist (مهندسی کامپیوتر، مهندسی برق، مهندسی مکانیک) with the requested branches (مکانیک خودرو، سیستم‌های پیشران، صنایع نفت و پتروشیمی، برق خودرو، سیستم‌های الکتریکی، الکترونیک، برنامه‌نویسی، هوش مصنوعی، شبکه و امنیت). **Added** the missing «سایر حوزه‌های مرتبط» under برق and کامپیوتر (seed + migration, `ON CONFLICT DO NOTHING`). Every branch without a ready course renders «به‌زودی». |
| C | Exactly two courses ready | `آشنایی با کلیات سیستم برقی خودرو` (مهندس رمضانی — کارشناس ارشد طراحی ایران‌خودرو) and `آشنایی با کلیات سیستم پیشران خودرو` (مهندس رشیدپور — کارشناس ارشد موتورهای هیبرید ایران‌خودرو), 40 h each, شرکت ایپکو ایران‌خودرو, مدرک معتبر از ایران‌خودرو, Roomit (رومیت) — the data already lived in the reference seed and matches the request. The course page lists title, description, audience, outcomes, duration, instructor + qualification, organisation, certificate, platform, registration status. **No price, start date, schedule or deadline is invented**: price row and «زمان شروع و برنامهٔ جلسات» show «به‌زودی» when nothing is stored (the previous "رایگان" label was removed); registration stays the existing enrolment system. |
| D | Roomit delivery | The Roomit link is now **private**: `link` is emptied in every public response (`/catalog`, `/search`, anonymous `/courses/:id`), filled only for staff and for the learner's own ACTIVE/COMPLETED enrolment; new **`GET /courses/:id/classroom`** (student route, enrolment-gated) returns `{ url }` or `null` («به‌زودی»); optional host allow-list **`ROOMIT_ALLOWED_HOSTS`** validated on write and again on read; no fake link is generated (both courses have none). |
| E | Automotive specialised courses | New table **`auto_topics`** + public `GET /auto-topics` + staff CRUD `GET/POST/PATCH/DELETE /content/auto-topics`; the nine topics are reference seed rows; the home section and `/auto` render from the API (static list only as offline fallback). Each topic shows «به‌زودی» until it is linked to a live course; managed from the admin panel («دوره‌ها» tab → «حوزه‌های دوره‌های تخصصی خودرو»). No fake course, no registration. |
| F | «فایل‌های آموزشی» | The four real ZIP packages were inspected (each: offline `index.html`, `article.md`, illustrations, Persian sources, `metadata.json`), titled/described from their own metadata, **bundled byte-for-byte** under `apps/api/prisma/seed/educational-files/`, and seeded as `files` rows through the platform's storage service (`STORAGE_DRIVER=local|s3`); downloads go through the existing access-controlled `GET /files/:id/download`. New **`local` storage driver** (`STORAGE_LOCAL_DIR`) for laptops; the seed is idempotent and restores a missing object; `deploy.sh` now runs the production seed after migrations. The files page has loading / error / empty states, real sizes (KB/MB), format, category, description, search + category filters and a real download button. |
| G | Educational articles | The magazine CMS of Phase 4 already provides dynamic articles (cover, date, author, reading time, categories, detail pages, related articles, Zoomit-like layout) with admin create / edit / publish / unpublish / delete. Verified in the browser smoke and e2e; not rebuilt. |
| H | Contact e-mail | `support@raderah.ir` everywhere: the public site setting `site.contactEmail` (default changed in the registry, data migration replaces the **untouched old default** `hello@raderah.ir`, a customised value is left alone); footer and «ارتباط با ما» read it from `GET /settings` (fallback = the documented default); the two hardcoded `hello@` strings are gone. |
| I | README | Complete step-by-step local development guide (10 steps as requested). |

## 2. Modified files

Backend (`apps/api`, `packages/shared`): `prisma/schema.prisma`, `prisma/seed.ts`, `prisma/seed/content.ts`,
`prisma/seed/reference-catalog.ts`, `src/app.module.ts`, `src/audit/audit.service.ts`,
`src/catalog/catalog.mappers.ts`, `src/catalog/catalog.service.ts`, `src/config/env.ts`, `src/config/env.test.ts`,
`src/content/content.service.ts`, `src/learning/learning.controller.ts`, `src/learning/learning.service.ts`,
`src/learning/learning.integration.test.ts`, `src/library/library.integration.test.ts`,
`src/settings/setting-keys.ts`, `src/storage/storage.service.ts`, `src/storage/storage.service.test.ts`, `.env.example`,
`packages/shared/src/index.ts`.

Frontend (`src/`): `components/Layout.tsx`, `lib/catalog.tsx`, `lib/courses.ts`, `lib/data.ts`, `lib/library.ts`,
`lib/store.tsx`, `pages/Admin.tsx`, `pages/Auto.tsx`, `pages/Contact.tsx`, `pages/Courses.tsx`, `pages/Dashboard.tsx`,
`pages/Home.tsx`, `pages/Learn.tsx`.

Infrastructure, docs, tests: `.gitignore`, `.dockerignore`, `scripts/deploy.sh`, `infra/.env.dev.example`,
`infra/.env.prod.example`, `infra/docker-compose.dev.yml`, `e2e/global-setup.ts`, `docs/api.md`, `docs/database.md`,
`docs/deployment.md`, `docs/environment-variables.md`, `docs/testing.md`, `README.md`.

## 3. Newly created files

- `apps/api/prisma/migrations/20261231130000_content_update_auto_topics_files/migration.sql`
- `apps/api/prisma/seed/reference-files.ts`
- `apps/api/prisma/seed/educational-files/RR-01-starter.zip` · `RR-02-clutch.zip` · `RR-03-torque.zip` · `RR-04-12v.zip`
- `apps/api/src/auto/auto.module.ts`, `auto-topics.controller.ts`, `auto-topics.service.ts`, `index.ts`
- `apps/api/src/learning/classroom.integration.test.ts`
- `e2e/03-content.spec.ts`
- `src/lib/site.ts`, `src/lib/site.test.ts`, `src/lib/roomit.ts`, `src/lib/auto.ts`, `src/lib/library.test.ts`
- `src/components/ClassroomButton.tsx`
- `src/pages/admin/AutoTopicsPanel.tsx`
- `docs/content-update-2026-12-31.md` (this report)

## 4. Frontend modifications

- **Course page (`pages/Courses.tsx`)** — Roomit box: enrolled learners get «ورود به کلاس در Roomit (رومیت)» from
  the enrolment-gated endpoint (`useClassroom`), otherwise «لینک ورود به کلاس: به‌زودی»; registration card shows
  «هزینهٔ دوره: به‌زودی» (when no price is stored), «زمان شروع و برنامهٔ جلسات: به‌زودی», «وضعیت ثبت‌نام: باز است».
- **Dashboard** — «ورود به کلاس» via `ClassroomButton` (compact in the overview, with a muted «به‌زودی» marker in
  the course tab); never from the public catalog field.
- **Files (`pages/Learn.tsx`)** — `/#/learn/files`: skeleton while loading, error state with «تلاش دوباره», empty
  state with «پاک‌کردن فیلترها», «N فایل در دسترس», KB/MB sizes, `<a download>` through `apiPath(files/:id/download)`;
  the centre card and the home card show the number of downloadable packages.
- **Automotive section** — `pages/Auto.tsx` and the home section render `useAutoTopics()` (database list; a
  topic linked to a live course links to the course page with «ثبت‌نام فعال», others show «به‌زودی»).
- **Contact e-mail** — `lib/site.ts` loads the public settings once (`parseSiteSettings` validates, defaults on
  failure, `mailto:` only for real addresses); footer and contact page use it.
- **Admin panel** — Roomit field renamed («لینک کلاس در رومیت») with the privacy rule explained, course list shows
  «لینک کلاس رومیت ثبت شده / به‌زودی», «بدون قیمت اعلام‌شده» instead of "free"; new `AutoTopicsPanel` (create,
  edit, link/unlink a course, order, show/hide, delete).
- FAQ copy updated (files are published; where the class link appears). `src/index.css`, palette, typography and
  layout untouched; `scripts/css-preserve-check.mjs` reports the same result as on `main`.

## 5. Backend modifications

- **Roomit privacy** — `toCourseDto` gets `opts { includeLink, allowedHosts }`; `visibleLink()` lets the URL out only
  for staff and active enrolments and only when it passes `roomitHostAllowed` (shared contract). `CatalogService`
  injects the environment; `LearningService.mine()/toEnrollmentDto` pass the enrolment status; `ContentService`
  validates the host when staff save a link (`400`).
- **`GET /courses/:id/classroom`** — `@Kinds("STUDENT")`; `visibleCourse` (404 when unpublished), active/completed
  enrolment required (403), `url` filtered by the allow-list.
- **Storage** — `STORAGE_DRIVER=local` with `STORAGE_LOCAL_DIR` (path-traversal guard, `exists()`), refused in
  production (env validation); `exists()` for s3 = `HeadObject`.
- **Automotive topics** — `AutoModule` (`AutoTopicsService` + two controllers), audit actions
  `content.auto_topic_*`.
- **Seed** — automotive topics (insert-once), `seedReferenceFiles` (bytes first, row second; restores a lost
  object; skipped on the in-memory driver), storage settings parsed with the shared `storageEnvSchema`.
- **Settings** — `site.contactEmail` default `support@raderah.ir`.
- **Deploy** — `scripts/deploy.sh` runs `SEED_MODE=production` seed after migrations (non-fatal, re-runnable);
  dev compose stack seeds on start and keeps objects in a named volume.

## 6. Database changes and migration details

One migration, additive only: `20261231130000_content_update_auto_topics_files`.

1. `CREATE TABLE auto_topics` (+ index `sortOrder`, FK `courseId → courses ON DELETE SET NULL`) — matches the new
   Prisma model (`migrate diff` reports no drift; the integration test verifies an empty database → up to date →
   no drift).
2. `UPDATE system_settings SET value = "support@raderah.ir" WHERE key = 'site.contactEmail' AND value =
   "hello@raderah.ir"` — only the untouched default is replaced.
3. Two `INSERT … SELECT … WHERE EXISTS(major) … ON CONFLICT DO NOTHING` for `elec.misc` and `comp.misc`.

No column changed or dropped, no row overwritten; existing records are untouched. The four packages are **not** in
the migration (binary data belongs in object storage) — they are written by the seed (rows + objects).

## 7. New and modified API endpoints

| Method | Path | Change |
| --- | --- | --- |
| `GET` | `/courses/:id/classroom` | **new** — enrolment-gated Roomit link (`ClassroomDto { courseId, platform, url \| null }`) |
| `GET` | `/auto-topics` | **new** — public active topics |
| `GET` / `POST` / `PATCH` / `DELETE` | `/content/auto-topics[/:id]` | **new** — staff management (`content.read` / `content.manage`) |
| `GET` | `/catalog`, `/search`, `/courses/:id` | modified — `link` is empty unless staff / active enrolment; `hasLink` added (non-breaking) |
| `GET` | `/me/enrollments` | modified — `course.link` follows the same rule |
| `PATCH/POST` | `/content/courses[/:id]` | modified — Roomit host allow-list enforced (`400`) |
| `GET` | `/files`, `/files/:id/download` | unchanged contract — now serve the four seeded packages |

## 8. Integration and configuration requirements

- `STORAGE_DRIVER=local` + `STORAGE_LOCAL_DIR=.storage` for a laptop; `s3` in production (unchanged).
- `ROOMIT_ALLOWED_HOSTS` optional — leave empty until the real Roomit domain is confirmed; then e.g. `roomit.ir`.
- Real Roomit links are stored per course in the admin panel (field «لینک کلاس در رومیت»); until then every class
  link shows «به‌زودی».
- After deploying: `scripts/deploy.sh` runs the production seed automatically (or run it manually once —
  `docs/deployment.md` §5).

## 9. Confirmation — all four educational files integrated

`RR-01-starter.zip` (288 936 B, sha256 `e14c1f6e…`), `RR-02-clutch.zip` (253 484 B, `83507009…`),
`RR-03-torque.zip` (252 934 B, `a1a481fb…`), `RR-04-12v.zip` (370 975 B, `79ee6eca…`) — bundled under
`apps/api/prisma/seed/educational-files/`, verified by sha256 before storage, seeded as PUBLIC `files` rows
(`ref-starter-no-crank`, `ref-clutch-slip`, `ref-torque-vs-power`, `ref-why-12-volts`, category «خودرو», format ZIP,
titles/descriptions from each package's `metadata.json`). Downloads verified byte-for-byte: API integration tests,
curl against the running stack and real browser downloads (Playwright, desktop and mobile viewports).

## 10. Build and test results (all actually run in this environment)

| Check | Result |
| --- | --- |
| `npm run typecheck:all` | clean |
| `npm run lint` | 0 errors, 48 warnings (identical count to `main`) |
| `npm run format:check` | clean |
| `npm run build:all` | shared → API → web built |
| `npm test` (web, vitest) | 8 suites / 30 tests passed |
| API suite on PostgreSQL 18 + Redis (`node scripts/test.mjs --maxWorkers=2`) | 22 suites / 188 tests passed (incl. migration drift check on an empty database) |
| `npm run test:e2e` (Playwright, Chromium) | 15 journeys passed (10 existing + 5 new) |
| Headless browser smoke (desktop 1366×900 + mobile 390×844, 15 routes) | expected content present, no console errors, no failed requests, no horizontal overflow, no stale e-mail |
| Local stack (`.env` → migrate → seed → API + preview) | all four downloads hash-identical; catalog link-free; enrolled learner receives the link; cancelling revokes it (403) |

Not run: the Docker image jobs and Trivy/audit (no Docker in this environment), Kavenegar/SMTP/gateway/SpotPlayer live
calls (no credentials — unchanged from before).

## 11. Unfinished tasks and remaining limitations

- **Roomit**: no real link exists yet (by instruction); `ROOMIT_ALLOWED_HOSTS` is empty until the domain is confirmed.
- **Start date / schedule / price**: not provided, so «به‌زودی» placeholders; a price can later be set in the admin
  panel (then the course goes through checkout).
- **S3 (Garage) path** for the seeded packages is covered by the same code path as every upload and by the existing
  storage smoke, but was not exercised here (no object store in this environment); the `local` driver was.
- **Docker dev stack** changes (seed on start, `api-storage-dev` volume) are syntactically validated only.
- **CI** on GitHub will run for the first time for this branch when it is pushed; the `.env.test`-driven API job needs
  no new service.
- Not pushed, not deployed — by instruction. The original repository is untouched: the work is one branch on top of
  `main` (2d7ca5a), delivered as `RadeRahV2-Updated.bundle` (git bundle, all refs).
