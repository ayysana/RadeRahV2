# Environment variables

Every variable the platform reads, where it is consumed, and whether it is a secret. Templates:
`apps/api/.env.example` (API), `infra/.env.dev.example`, `infra/.env.prod.example` (compose stacks).
**Never commit real values.** The API refuses to start if the environment is invalid, and in
production also if it is insecure (the `env.ts` schema is the source of truth; this page explains it).

## API (`apps/api`)

| Variable | Secret | Default | Description |
| --- | --- | --- | --- |
| `NODE_ENV` | – | `development` | `development` \| `test` \| `production`. Production enables all hardening rules. |
| `PORT` / `HOST` | – | `4000` / `0.0.0.0` | Listen address (inside the container). |
| `LOG_LEVEL` | – | `info` | pino level: `trace`…`fatal`. `fatal` in tests. |
| `DATABASE_URL` | ✔ | – | `postgresql://user:pass@host:5432/db` (dedicated non-superuser role). |
| `DATABASE_POOL_MAX` | – | `10` | Max pg pool connections per API replica (prod 20; server max 200). |
| `DATABASE_STATEMENT_TIMEOUT_MS` | – | `30000` | Per-statement timeout. |
| `DATABASE_QUERY_TIMEOUT_MS` | – | `60000` | Client-side query timeout. |
| `CORS_ORIGINS` | – | *(dev: localhost:3000)* | Exact origin allow-list, comma-separated. Production: required, `https://` only, no `*`. |
| `CORS_MAX_AGE_SECONDS` | – | `600` | Preflight cache. |
| `TRUST_PROXY` | – | `false` | `true` only behind nginx (client IPs from `X-Forwarded-For`). |
| `APP_VERSION` | – | `2.0.0` | Build identifier shown by `/health` (deploy script injects the git SHA). |
| `REDIS_URL` | ✔ | *(empty)* | Shared rate-limit counters across replicas. **Required in production**; empty → in-process fallback (development only). |
| `COOKIE_DOMAIN` | – | *(empty)* | Development only (a cross-subdomain dev setup). Production requires it empty: SPA and API share one host and session cookies are host-only `__Host-` (refused at boot otherwise). |
| `PUBLIC_WEB_URL` | – | `http://localhost:3000` | Public base URL of the web app, used for links in e-mails (invitation). `https://` in production. |
| `OTP_HMAC_SECRET` | ✔ | – | ≥32 chars. HMAC key for one-time passwords (only HMACs are stored). |
| `MFA_ENCRYPTION_KEY` | ✔ | – | `openssl rand -base64 32` — encrypts TOTP secrets at rest. Must differ from `FIELD_ENCRYPTION_KEY` in production. |
| `FIELD_ENCRYPTION_KEY` | ✔ | – | `openssl rand -base64 32` — encrypts phone/e-mail columns at rest (deterministic AES-256-GCM). |
| `SESSION_TTL_HOURS` / `SESSION_IDLE_HOURS` / `STAFF_SESSION_TTL_HOURS` | – | `720` / `168` / `12` | Absolute / idle session lifetime (students), absolute lifetime for staff. |
| `OTP_TTL_SECONDS` / `OTP_RESEND_COOLDOWN_SECONDS` | – | `120` / `90` | OTP validity and resend cooldown. |
| `OTP_MAX_PER_PHONE_PER_HOUR` / `OTP_MAX_PER_IP_PER_HOUR` / `OTP_VERIFY_MAX_ATTEMPTS_PER_PHONE_PER_HOUR` | – | `5` / `20` / `10` | OTP quotas (also the per-code attempt limit). |
| `LOGIN_MAX_FAILURES` / `LOGIN_LOCK_MINUTES` / `MFA_CHALLENGE_TTL_SECONDS` / `STAFF_INVITATION_TTL_HOURS` | – | `5` / `15` / `300` / `72` | Lockout thresholds and ticket lifetimes. |
| `SMS_PROVIDER` | – | `console` | `console` (dev, prints to stderr) \| `mock` (tests) \| `kavenegar`. Production: `kavenegar` only. |
| `KAVENEGAR_API_KEY` / `KAVENEGAR_OTP_TEMPLATE` | ✔ / – | *(empty)* | Kavenegar lookup (template) OTP API. |
| `MAIL_PROVIDER` | – | `console` | `console` \| `mock` \| `smtp`. Production: `smtp` only. |
| `SMTP_HOST` / `SMTP_PORT` / `SMTP_SECURE` / `SMTP_USER` / `SMTP_PASS` | ✔ (user, pass) | `587` / `false` | SMTP account. TLS is mandatory: with `SMTP_SECURE=false` (STARTTLS) the connection fails unless STARTTLS succeeds (`requireTLS`); `TLSv1.2` minimum. |
| `MAIL_FROM` | – | `no-reply@raderah.ir` | From address. |
| `SPOTPLAYER_PROVIDER` | – | `mock` | `mock` (development/tests, never contacts SpotPlayer) \| `panel` (real panel API). Production: `panel` only. |
| `SPOTPLAYER_API_KEY` | ✔ | *(empty)* | SpotPlayer panel API key (`$API` header). Required in production. |
| `SPOTPLAYER_PANEL_URL` / `SPOTPLAYER_APP_URL` | – | `https://panel.spotplayer.ir` / `https://app.spotplayer.ir` | API origin (licence create/edit) and web-player origin (cookie sync). Exact `https://` origins in production. |
| `SPOTPLAYER_TEST_MODE` | – | `false` | Licences carry SpotPlayer's `test` flag. Refused in production. |
| `SPOTPLAYER_WEB_DEVICES` | – | `1` | Web-player devices per licence (0–99). |
| `SPOTPLAYER_TIMEOUT_MS` | – | `10000` | Outbound SpotPlayer call timeout (1000–60000). |
| `SPOTX_MAX_PER_IP_PER_MINUTE` | – | `30` | Rate limit of the web-player cookie-sync route (`/api/v1/spotx`), per IP. |
| `STORAGE_DRIVER` | – | `memory` | `local` (directory on the machine — development on a laptop; uploads and the four reference packages survive restarts) \| `memory` (tests; objects live in the API process and the reference packages are not seeded) \| `s3`. Production: `s3` only. |
| `STORAGE_LOCAL_DIR` | – | `.storage` | Directory of the `local` driver; relative paths resolve against the API working directory (`apps/api`). Never commit it (in `.gitignore`). |
| `S3_ENDPOINT` | – | *(empty)* | S3-compatible service endpoint the API talks to (AWS default when empty). Production: `https://`, or a private-network `http://` endpoint (the compose service) **together with** `S3_PUBLIC_ENDPOINT`. |
| `S3_PUBLIC_ENDPOINT` | – | *(empty)* | Exact `https://` origin presigned download links are signed for — the host browsers call (nginx `files.<domain>` → object store). Empty: links are signed for `S3_ENDPOINT` (development, same host). |
| `S3_REGION` | – | `raderah` | Signing region — must equal the service's region (Garage `s3_region`). |
| `S3_BUCKET` / `S3_ACCESS_KEY_ID` / `S3_SECRET_ACCESS_KEY` | ✔ (secret) | *(empty)* | Bucket and credentials; required in production. |
| `S3_FORCE_PATH_STYLE` | – | `true` | Path-style addressing (Garage and most S3-compatible services). |
| `UPLOAD_MAX_MB` | – | `25` | Largest upload accepted through the API (raw body). If you raise it, raise nginx's `client_max_body_size` for `/api/v1/files/upload` too (`infra/nginx/snippets/locations.conf`, 26 MB by default). |
| `DOWNLOAD_LINK_SECONDS` | – | `600` | Lifetime of signed download links. |
| `ROOMIT_ALLOWED_HOSTS` | – | *(empty)* | Comma-separated hosts a course's Roomit classroom link may point to (exact host or a subdomain, e.g. `roomit.ir`). Empty: any absolute http(s) link (the schema minimum). Checked when staff save a link (`400`) and again before a link is handed to an enrolled learner (a disallowed one is never returned). |
| `PAYMENT_PROVIDER` | – | `disabled` | `disabled` (online payments off; wallet still works) \| `zarinpal` \| `idpay` \| `fake` (development/tests only — **refused in production**). |
| `PAYMENT_SANDBOX` | – | `false` | Gateways' sandbox mode. Refused in production (no sandbox payments on a live site). |
| `ZARINPAL_MERCHANT_ID` | ✔ (secret) | *(empty)* | Required when `PAYMENT_PROVIDER=zarinpal`. |
| `IDPAY_API_KEY` | ✔ (secret) | *(empty)* | Required when `PAYMENT_PROVIDER=idpay`. |
| `ZARINPAL_BASE_URL` / `IDPAY_BASE_URL` | – | `https://payment.zarinpal.com` / `https://api.idpay.ir/v1.1` | Gateway API origins; `https://` required in production. |
| `PAYMENT_TIMEOUT_MS` | – | `15000` | Outbound gateway call timeout (1000–60000). |
| `PUBLIC_WEB_URL` | ✔ | – | Also used for payment callbacks (`/api/v1/payments/callback/<gateway>`) and the result page redirects — must be the public address the gateway can reach. |

## Compose / infrastructure (`infra/.env.prod`)

| Variable | Secret | Description |
| --- | --- | --- |
| `RR_SERVER_NAME` | – | Exact public domain (nginx `server_name`, cookies). |
| `RR_TLS_ENABLED` | – | Must be `true` in production (`false` only for private smoke tests with `ALLOW_INSECURE_TLS=1`). |
| `RR_BIND` | – | Interface the `web` service publishes 80/443 on (default `0.0.0.0`). While TLS is off, `deploy.sh` forces `127.0.0.1` so the plaintext smoke-test stack is private. |
| `CERTBOT_EMAIL` | – | Let's Encrypt account (the on-demand `certbot` service; scheduled renewal runs through `scripts/renew-cert.sh` — see `docs/deployment.md`). |
| `BACKUP_DIR` / `BACKUP_RETENTION_DAYS` / `BACKUP_MIN_FREE_MB` | – | Backup location, prune horizon (default 14 days) and the free-space warning threshold (`scripts/backup.sh`). |
| `BACKUP_GPG_RECIPIENT` | – | gpg key id: every backup artifact is encrypted (and `restore.sh` decrypts). |
| `BACKUP_OFFSITE_CMD` | – | Runs once per backup artifact with its file path in `$1` (e.g. an `rsync` one-liner) — the off-site copy. |
| `HEALTHCHECK_PING_URL` | – | Dead-man's-switch URL pinged by `backup.sh` and `renew-cert.sh` (success / `<url>/fail`); a job that stops running alerts by its silence (see `docs/monitoring.md`). |
| `POSTGRES_USER` / `POSTGRES_PASSWORD` / `POSTGRES_DB` | ✔ / – | Database role and database (the app role, not superuser). |
| `GARAGE_RPC_SECRET` | ✔ | `openssl rand -hex 32` — cluster RPC secret. |
| `GARAGE_ADMIN_TOKEN` | ✔ | `openssl rand -base64 32` — Garage admin API/GUI token. |
| `S3_ACCESS_KEY_ID` / `S3_SECRET_ACCESS_KEY` | ✔ / ✔ | Storage credentials (Garage default key or your provider's). |
| `S3_BUCKET` | – | Private bucket name. |
| `S3_ENDPOINT` / `S3_PUBLIC_ENDPOINT` | – | Private S3 endpoint the API uses (`http://garage:3900`) and the public `https://files.<domain>` browsers use for presigned downloads (nginx `files.<domain>` → garage:3900; needs a DNS A record and the certificate to include the name). Both are API variables too (table above). |
| `GIT_SHA` | – | Deployed revision: web image label and the API's `APP_VERSION` (set by the deploy script from `git rev-parse`). |

## How the scripts read `.env.prod` (never `source`)

`scripts/lib.sh → load_env_file` parses the file as data the way `docker compose --env-file` does, and never
executes it: `KEY=value` lines, `#` comments, inline comments after **unquoted** values (`A=true  # note`),
matching single or double quotes (double quotes process `\"` `\\` `\n`), an optional `export` prefix.
Values are exported with `export "$key=$value"` — no expansion, no command substitution, ever.
`$` outside single quotes is **refused** with a message (write such a secret in single quotes); `${VAR}`
interpolation is not supported — repeat the literal value. Malformed lines, unterminated quotes and text after
a closing quote stop the deploy with the line number. Regression tests: `tests/ops-scripts.test.ts`.
