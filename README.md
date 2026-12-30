# رَدِ راه (RadeRah) — full-stack platform

Persian engineering-education platform: the **approved React design** (repo root) backed by a
**NestJS + Prisma + PostgreSQL 18** API (`apps/api`), Redis, S3-compatible storage (Garage) and nginx.

```
npm ci                         # exact lockfile install (Node 24)
npm run db:migrate             # prisma migrate deploy (apps/api/.env)
npm run db:seed                # development seed (reference content + demo data)
npm run dev                    # approved frontend on :3000 (proxies /api → :4000)
npm run dev -w @raderah/api    # API on :4000 (tsc watch + node --watch)
npm test && npm test -w @raderah/api          # unit + integration (PostgreSQL, Redis)
npm run test:e2e                             # Playwright journeys (build the API first; npx playwright install chromium)
npm run lint && npm run typecheck:all && npm run build:all
```

Authentication (Phase 1): students sign in with a phone OTP (`/login`, `/signup`; dev codes are printed by
the `console` SMS provider). Staff use e-mail + password + mandatory TOTP (`/staff/login`) and are
provisioned by invitation only — create the first admin with
`npm run admin:invite -w @raderah/api -- --email you@example.com --role SUPER_ADMIN`.

Catalog and learning (Phase 2): the approved course tree, course pages, dashboard and the
users/courses/reviews tabs of the admin panel run on the real API (`/api/v1/catalog`, `/content/*`,
enrolments, server-computed progress, moderated reviews).

Video (Phase 3): courses linked to SpotPlayer (`spotCourseIds`) get one sealed licence per enrolment; learners
watch on `/#/courses/<major>/<cat>/<course>/watch` (SpotPlayer web player + presence-based progress).
`SPOTPLAYER_PROVIDER=mock` (default outside production) never contacts SpotPlayer; production requires
`panel` + `SPOTPLAYER_API_KEY` and has not been verified against a live account.

Files and articles (Phase 4): the learning files library (`/api/v1/files`, staff upload ≤ 25 MB or external
links, `RESTRICTED` files need an active enrolment) is stored in S3-compatible object storage
(`STORAGE_DRIVER=s3` in production; `memory` elsewhere) and the magazine's four real articles are managed
through the articles CMS (`/api/v1/articles`, Markdown bodies, drafts invisible until published).

Payments (Phase 5): a wallet ledger with a one-time welcome bonus, orders with frozen prices, checkout
by wallet or by gateway (ZarinPal / IDPay adapters behind one interface), verification with the gateway
on callback, reconciliation, invoices and staff refunds (`/api/v1/payments`, `/me/wallet`, `/me/orders`,
`/me/invoices`). `PAYMENT_PROVIDER=disabled` by default; `fake` exists for development/tests only and
is refused in production. **No real gateway has been exercised yet** (no merchant account).

Admin panel (Phase 6): every admin API has a UI — users, courses, files (download rules), articles,
reviews, enrolments, SpotPlayer licences, finance (orders, payments, refunds, wallet adjustments),
typed settings (`SUPER_ADMIN` only) and the read-only audit log — each tab visible only to roles with
the matching permission.

Notifications and contact (Phase 7): learners get in-app notifications for real events (welcome bonus, a
verified top-up, a delivered order, a refund, a review decision, staff broadcasts) with an unread bell in the
header (`/#/notifications`, `/api/v1/me/notifications`); optional e-mail is logged per attempt and only ever
`SENT` when the SMTP provider confirmed it, with bounded retries (`/api/v1/admin/mail`). Staff broadcast to all
active students or one course's learners; the public "ارتباط با ما" form lands in the staff inbox
(`/api/v1/contact`, `/api/v1/admin/messages`).

Security review (Phase 8): the whole implementation was reviewed in three independent passes; the findings, fixes and the
few accepted risks are listed in `docs/security.md` (Phase 8). Highlights: refunded orders can never be re-delivered through a
payment, an "unpaid" gateway answer is not final while the payment window is open, second verified payments return to the
wallet, staff login answers strangers uniformly, staff-stored links are `http(s)`-only and the web has a single
`safeUrl()` door into `href`, production cookies are host-only `__Host-`, the wallet ledger is append-only at the
database level, and `npm audit` shows no reachable critical/high advisory. `scripts/storage-smoke.mjs` verifies the
S3 driver against a real endpoint.

Testing and deployment (Phases 9–10): `npm run test:e2e` runs 10 Playwright journeys (student and staff) against the
production build and the real API; CI has eight jobs (static, build, API tests on PostgreSQL/Redis/Garage, E2E, web tests,
Docker images incl. `nginx -t` on the TLS template, audit). `scripts/deploy.sh` = validate env (the env file is parsed,
never `source`d) → backup → build → migrate → up → health → HTTP smoke → storage smoke inside the api container.
Downloads: the API talks to Garage on the private network and signs links for `S3_PUBLIC_ENDPOINT` (`https://files.<domain>`,
proxied by nginx with `Host` preserved — needs a DNS record and the certificate to include the name).

Full stack in Docker: `docker compose -f infra/docker-compose.dev.yml --env-file infra/.env.dev up`.
Production: `scripts/deploy.sh` (see `docs/deployment.md`).

Documentation: `docs/architecture.md`, `docs/database.md`, `docs/api.md`, `docs/security.md`,
`docs/deployment.md`, `docs/monitoring.md`, `docs/backup-and-recovery.md`, `docs/environment-variables.md`,
`docs/testing.md`, `docs/final-report.md`.

> Branch protection: the CI jobs above only *gate* merges if `main` requires them (Settings →
> Branches → require the status checks). The audit job fails on critical/high advisories in the
> production dependency tree; the docker job scans images with Trivy — protection is what makes
> that a gate rather than a report.

> Design rule: the public UI is the approved design (https://raderah-preview-3i30.zai-ai.site/). Changes to
> `src/` are limited to wiring real APIs and functional states; visuals, palette, typography and layout stay.
