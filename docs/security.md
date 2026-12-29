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
- The wallet shown in the approved dashboard is still a client-side placeholder until Phase 5 (no money moves); the admin panel is still the approved mock until Phase 6 (only its gate is real).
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
