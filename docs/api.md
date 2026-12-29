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
| Authentication | HttpOnly session cookie (`raderah_session`). Every route **requires a session unless documented as public** (secure by default). Staff-only routes need a staff session. |
| CSRF / origin | Every `POST/PUT/PATCH/DELETE` must carry `Origin` (allow-listed) **and** the header `X-CSRF-Token` equal to the readable cookie `raderah_csrf` (double-submit bound to the session). Missing/foreign origin or token → `403 CSRF_INVALID`. Server-to-server callbacks (payment webhooks) are exempt by path. |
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

## Module map (filled in per phase)

- Phase 0: `config`, `prisma`, `settings`, `health`, `logging`, `common`.
- Phase 1: `crypto` (field cipher, TOTP), `ratelimit` (Redis), `sms`, `mail`, `audit`, `users`, `auth` (OTP, sessions, guards, MFA, invitations).
