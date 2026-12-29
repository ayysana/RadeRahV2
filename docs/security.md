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

- `TRUST_PROXY=true` is required in production so client IPs are trusted for rate limiting (Phase 1 adds the limiter).
- CSP directives for SpotPlayer hosts were derived from its official documentation and must be re-checked with real credentials.
- Docker/Compose files are validated by CI on GitHub runners; the sandbox used for development had no Docker daemon.
