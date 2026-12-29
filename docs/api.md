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
| Idempotency of idempotent verbs | `GET` never mutates; mutating routes require the CSRF header (Phase 1). |
| Correlation | Send/accept `X-Request-Id` (8–64 chars `[A-Za-z0-9_-]`); echoed on every response and present in errors. |

## Phase 0 — endpoints

| Method | Path | Auth | Description |
| --- | --- | --- | --- |
| `GET` | `/health` | public | Liveness: `{ status:"ok", service, version, environment, uptimeSeconds, timestamp }`. |
| `GET` | `/health/ready` | public | Readiness: checks the database; `503` with `checks[]` when a dependency is down. |

## Module map (filled in per phase)

- Phase 1: auth (OTP, sessions, MFA), users — see the dedicated section added in Phase 1.
