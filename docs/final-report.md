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
| 2 — Courses, categories, enrollment, learning | – | ⚫ | |
| 3 — SpotPlayer | – | ⚫ | |
| 4 — Files, storage, articles | – | ⚫ | |
| 5 — Payments, orders, invoices | – | ⚫ | |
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

## 5. External dependencies (credentials required before launch)

| Dependency | Used for | Status |
| --- | --- | --- |
| SpotPlayer panel API key (`$API` header) | video licences | 🔴 not available — architecture + mock provider (Phase 3) |
| SMS provider (Kavenegar or compatible) | OTP + notifications | 🔴 not available — console provider only outside production |
| SMTP account | e-mail notifications | 🔴 not available |
| Payment gateway (ZarinPal / IDPay) merchant + eNAMAD | online payments | 🔴 disabled until approval + credentials |
