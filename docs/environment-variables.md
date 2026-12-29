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

## Compose / infrastructure (`infra/.env.prod`)

| Variable | Secret | Description |
| --- | --- | --- |
| `RR_SERVER_NAME` | – | Exact public domain (nginx `server_name`, cookies). |
| `RR_TLS_ENABLED` | – | Must be `true` in production (`false` only for private smoke tests with `ALLOW_INSECURE_TLS=1`). |
| `CERTBOT_EMAIL` | – | Let's Encrypt account (only for the on-demand `certbot` service). |
| `POSTGRES_USER` / `POSTGRES_PASSWORD` / `POSTGRES_DB` | ✔ / – | Database role and database (the app role, not superuser). |
| `GARAGE_RPC_SECRET` | ✔ | `openssl rand -hex 32` — cluster RPC secret. |
| `GARAGE_ADMIN_TOKEN` | ✔ | `openssl rand -base64 32` — Garage admin API/GUI token. |
| `S3_ACCESS_KEY_ID` / `S3_SECRET_ACCESS_KEY` | ✔ / ✔ | Storage credentials (Garage default key or your provider's). |
| `S3_BUCKET` | – | Private bucket name. |
| `S3_ENDPOINT` / `S3_PUBLIC_ENDPOINT` | – | Internal S3 endpoint (API) and the endpoint browsers use for presigned URLs (nginx `files.<domain>` → garage:3900). |
| `GIT_SHA` | – | Image label set by the deploy script. |
