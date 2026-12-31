# رَدِ راه (RadeRah) — full-stack platform

Persian engineering-education platform: the **approved React design** (repo root, `src/`) backed by a
**NestJS + Prisma + PostgreSQL 18** API (`apps/api`), Redis, S3-compatible object storage (Garage) and nginx.
Content update of 2026-12-31 (this version): Roomit classroom links made private + enrolment-gated, the four
real educational packages in the learning files library, database-managed automotive course topics, two extra
reference branches, and the support e-mail everywhere. Details: `docs/content-update-2026-12-31.md`.

```
apps/api          NestJS API + Prisma schema, migrations, seed (incl. the four educational packages)
packages/shared   typed contracts (zod schemas, DTOs) shared by the API and the web app
src/              the approved Vite/React web app (design: https://raderah-preview-3i30.zai-ai.site/)
infra/            docker compose stacks, nginx, Garage
docs/             architecture, database, API, security, deployment, environment, testing
scripts/          deploy, backup, smoke and CI helpers
```

## Local development, step by step

### 1. Required software

| Software | Version | Why |
| --- | --- | --- |
| [Node.js](https://nodejs.org) | 24 (`>=24.11 <25`) | API and web app runtime; npm ≥ 11 is bundled |
| [PostgreSQL](https://www.postgresql.org) | 18 | database (migrations target 18) |
| [Redis](https://redis.io) | 7+ | rate limits, locks, job claims (required by the API in every environment) |
| Docker + Compose v2 | optional | the full local stack in containers (see "Full stack in Docker") |

Git, a terminal and about 2 GB of disk. No object store is needed on a laptop — the API's `local` storage
driver keeps uploaded files in a directory of the repository.

### 2. Install project dependencies

```bash
git clone https://github.com/ayysana/RadeRahV2.git
cd RadeRahV2
npm ci                     # exact lockfile install of the whole workspace (API + shared + web)
npm run build -w @raderah/shared   # the web app and the API import the built shared contracts
npm run db:generate -w @raderah/api # Prisma client (generated into apps/api/src/generated, not committed)
```

### 3. Configure environment variables

```bash
cp apps/api/.env.example apps/api/.env
```

Open `apps/api/.env` and set at least:

- `DATABASE_URL` — your database, e.g. `postgresql://raderah:raderah@127.0.0.1:5432/raderah?schema=public`
  (the user must not be the database superuser).
- `REDIS_URL` — e.g. `redis://127.0.0.1:6379/0`.
- The three secrets: `OTP_HMAC_SECRET`, `MFA_ENCRYPTION_KEY`, `FIELD_ENCRYPTION_KEY` — generate each with
  `openssl rand -base64 32` (the two keys must differ).
- Storage for a laptop: `STORAGE_DRIVER=local` with `STORAGE_LOCAL_DIR=.storage` (the template already
  contains these; the directory is created on demand and is never committed).

The template is complete for development: SMS and mail print to the console (`SMS_PROVIDER=console`,
`MAIL_PROVIDER=console`), SpotPlayer is mocked, payments are disabled. Never commit the real `.env`.
Every variable is described in `docs/environment-variables.md`.

### 4. Initialise the local database

Create the database and a dedicated role once (adjust names to `DATABASE_URL`):

```bash
psql -U postgres -c "CREATE ROLE raderah LOGIN CREATEDB PASSWORD 'raderah';"
psql -U postgres -c "CREATE DATABASE raderah OWNER raderah ENCODING 'UTF8' TEMPLATE template0;"
```

`CREATEDB` lets the same role run the API test suite (each Jest worker clones the test database). Start
PostgreSQL and Redis and make sure both accept connections on the addresses in the `.env`.

### 5. Run database migrations

```bash
npm run db:migrate            # prisma migrate deploy — applies prisma/migrations/* in order
npm run db:seed               # reference content: 7 majors, 35 branches, the 2 courses, 4 articles,
                             # 9 automotive topics, settings defaults, the 4 educational packages (+ demo data)
```

The seed is idempotent (it inserts once by natural key and never overwrites what you change in the admin
panel) and safe to re-run. Development mode adds demo data: one student with phone `091200000001` enrolled in
both courses.

### 6. Start the backend

```bash
npm run dev -w @raderah/api   # compiles, then watches: API on http://localhost:4000 (logs JSON)
```

Check it: `curl http://localhost:4000/api/v1/health/ready` answers `{"data":{"status":"ready",…}}`.

### 7. Start the frontend

```bash
npm run dev                   # Vite dev server on http://localhost:3000 (proxies /api → :4000)
```

### 8. Access the website locally

Open <http://localhost:3000>. Students sign in with a phone OTP — in development the code is printed in the
API console as `[DEV SMS] 0912…  کد ورود رَدِ راه: 123456`. Staff use e-mail + password + TOTP and are
created by invitation only:

```bash
npm run admin:invite -w @raderah/api -- --email you@example.com --name "Your Name" --role SUPER_ADMIN
```

The command prints a single-use link (valid 72 h); open it **on the same host the API sees** (the link is
built from `PUBLIC_WEB_URL`), set a password and enrol an authenticator app. The staff login is at
`/#/staff/login`, the admin panel at `/#/admin`.

### 9. Test the new features

| Where | What to check |
| --- | --- |
| Home (`/#/`) | «معرفی رشته‌ها» with a «به‌زودی» badge; the automotive topics section; the files card shows the number of downloadable packages. |
| `/#/courses` → مهندسی برق / مهندسی مکانیک / مهندسی کامپیوتر | Tree major → branch → course; the two ready courses (40 h, شرکت ایپکو ایران‌خودرو, مهندس رمضانی / مهندس رشیدپور); every other branch shows «به‌زودی». Price, start date and class link show «به‌زودی» until set. |
| Course page → «ثبت‌نام در دوره» | Enrolment through the existing system (free courses enrol directly, priced courses go to checkout). Once enrolled, the registration card says the Roomit class link is «به‌زودی» until one is stored. |
| `/#/learn/files` | «فایل‌های آموزشی» lists the four packages with category, format, size and description; the search and category filters work. |
| `/#/learn/articles` | Magazine articles with cover, reading time, categories and detail pages — created and published from the admin panel («مقالات» tab). |
| `/#/auto` | «دوره‌های تخصصی خودرو»: nine topics, each «به‌زودی». Managed in the admin panel «دوره‌ها» tab (bottom section). |
| `/#/contact` and the footer | «ارتباط با ما» shows `support@raderah.ir` (from the public site settings; editable in the admin panel «تنظیمات»). |
| Admin panel → «دوره‌ها» → edit a course | Field «لینک کلاس در رومیت»: store a real Roomit link and it is shown **only** to enrolled learners on the course page and the dashboard (never in a public response). |

Roomit: until real links are provided, every class link stays «به‌زودی». When the real Roomit domain is
confirmed, set `ROOMIT_ALLOWED_HOSTS=roomit.ir` (comma-separated, exact host or subdomain) in `apps/api/.env`
so a mistyped link is refused when staff save it.

### 10. Access and download the four educational files

The four packages (`RR-01-starter.zip`, `RR-02-clutch.zip`, `RR-03-torque.zip`, `RR-04-12v.zip` — each an
offline article: `index.html`, the Markdown source, illustrations and sources) are stored through the
platform's own storage service by the seed and downloaded through the regular access-controlled route:

```bash
curl http://localhost:4000/api/v1/files?page=1&pageSize=100          # the four rows (id ref-…, format ZIP)
curl -OJ http://localhost:4000/api/v1/files/ref-starter-no-crank/download   # RR-01-starter.zip
curl -OJ http://localhost:4000/api/v1/files/ref-clutch-slip/download        # RR-02-clutch.zip
curl -OJ http://localhost:4000/api/v1/files/ref-torque-vs-power/download   # RR-03-torque.zip
curl -OJ http://localhost:4000/api/v1/files/ref-why-12-volts/download      # RR-04-12v.zip
```

or simply open `/#/learn/files` and press «دانلود» (no sign-in needed — they are `PUBLIC`). The bytes are
stored under `apps/api/.storage/` with the `local` driver (object storage in production), exactly as
provided — `sha256sum` of a download equals the `sha256` registered in
`apps/api/prisma/seed/reference-files.ts`. Staff can change title/description/category or restrict a
file to a course's learners from the admin panel «فایل‌ها» tab; the seed never overwrites those edits.
A deleted object is restored by the next `npm run db:seed`.

## Tests and quality checks

```bash
npm test && npm test -w @raderah/api          # web unit tests + API integration tests (need PostgreSQL 18 + Redis)
npm run lint && npm run typecheck:all && npm run format:check
npm run build:all                              # shared → API → web
npm run test:e2e                               # Playwright journeys (build the API first; npx playwright install chromium)
```

The API suite loads `apps/api/.env.test` (database `raderah_test`, Redis `/1`); every Jest worker gets its
own cloned database. `node scripts/test.mjs --maxWorkers=2` runs it the way CI does.

## Full stack in Docker

```bash
cp infra/.env.dev.example infra/.env.dev       # fill the marked secrets
docker compose -f infra/docker-compose.dev.yml --env-file infra/.env.dev up -d --build
```

The API container migrates, seeds (incl. the four packages, kept in the `api-storage-dev` volume) and
starts; the web container builds the app on <http://localhost:3000>.

## Production

`scripts/deploy.sh` (see `docs/deployment.md`): validate env → backup → build images → migrations →
reference seed (idempotent) → up → health → HTTP smoke → storage smoke. It never removes volumes and never
drops data. Nothing is deployed by this repository by itself — run it from the server.

> Branch protection: the CI jobs above only _gate_ merges if `main` requires them (Settings →
> Branches → require the status checks).

> Design rule: the public UI is the approved design (https://raderah-preview-3i30.zai-ai.site/). Changes to
> `src/` are limited to wiring real APIs and functional states (loading / empty / error) and the content
> listed in `docs/content-update-2026-12-31.md`; visuals, palette, typography and layout stay.

Documentation: `docs/architecture.md`, `docs/database.md`, `docs/api.md`, `docs/security.md`,
`docs/deployment.md`, `docs/monitoring.md`, `docs/backup-and-recovery.md`, `docs/environment-variables.md`,
`docs/testing.md`, `docs/final-report.md`.
