# Deployment (production)

Target: a single Linux host (Ubuntu 24.04 / Debian 13) in Iran or nearby with Docker Engine + Compose v2,
2 vCPU / 4 GB RAM minimum, 40 GB SSD, DNS for `raderah.ir` (and `files.raderah.ir`) pointing to the host.
Programs must be reachable from Iran: all dependencies are self-hosted except the external providers
(SpotPlayer, SMS/SMTP/payment gateways) chosen by the operator.

## 1. Prerequisites

```bash
# on the server
curl -fsSL https://get.docker.com | sh          # Docker Engine with compose v2 plugin
sudo usermod -aG docker deploy                   # dedicated 'deploy' user
sudo apt-get install -y rsync                   # for off-site backups
git clone https://github.com/ayysana/RadeRahV2.git /opt/raderah   # the work branch until launch
cd /opt/raderah && git checkout work/raderah-complete-platform
```

## 2. Configuration

```bash
cp infra/.env.prod.example infra/.env.prod && chmod 600 infra/.env.prod
nano infra/.env.prod      # every value marked change-me MUST be replaced (deploy.sh refuses placeholders)
# generate secrets:
openssl rand -hex 32       # GARAGE_RPC_SECRET
openssl rand -base64 32   # GARAGE_ADMIN_TOKEN
openssl rand -hex 16       # S3_ACCESS_KEY_ID, openssl rand -hex 32 → S3_SECRET_ACCESS_KEY
```

Full list: `docs/environment-variables.md`. The API validates the same variables at boot (`config/env.ts`).

The scripts read `.env.prod` as **data** (never `source` it): `KEY=value`, `#` comments, inline comments after
unquoted values, matching quotes; `$` outside single quotes is refused (write such a secret in single quotes).

DNS: `raderah.ir` **and** `files.raderah.ir` → A records on this host. `S3_PUBLIC_ENDPOINT=https://files.<domain>`
is what presigned download links are signed for; nginx proxies that host to the object store
(`infra/nginx/templates-tls/default.conf.template`, `Host` preserved). The API reaches Garage on the private
compose network (`S3_ENDPOINT=http://garage:3900`) — accepted in production only together with an `https://`
public endpoint. The certificate must include both names (the `certbot` service requests both).

## 3. TLS certificate (Let's Encrypt, HTTP-01 webroot)

```bash
# start the stack once with RR_TLS_ENABLED=false ALLOW_INSECURE_TLS=1 scripts/deploy.sh --skip-backup  (private smoke test)
# set CERTBOT_EMAIL=you@example.com in infra/.env.prod (needed only for this service), then:
docker compose -f infra/docker-compose.prod.yml --env-file infra/.env.prod --profile certbot run --rm certbot
# → /etc/letsencrypt inside ./certbot/conf ; then set RR_TLS_ENABLED=true and redeploy
./scripts/deploy.sh
```
The certificate covers `RR_SERVER_NAME` **and** `files.RR_SERVER_NAME` (both `-d` names in the compose file), so
the `files.` DNS record must exist before issuing. Renewal: rerun the `certbot` service monthly (cron) and
`docker compose … exec web nginx -s reload`.

## 4. Deploy / rollback

```bash
./scripts/deploy.sh              # validate env → compose config → backup → build → migrate → up → health → HTTP smoke → storage smoke
./scripts/rollback.sh            # previous images (raderah-api:rollback / raderah-web:rollback)
./scripts/smoke.sh               # readiness, SPA, error envelope, HSTS/CSP, TLS validity
```

`deploy.sh` in order: validates the env file (required keys, no `change-me` placeholders, no wildcard CORS, HTTPS
mandatory), renders `docker compose config`, backs up the database (refuses to continue if that fails), tags the
current images as `:rollback`, builds, runs `prisma migrate deploy`, starts `api`/`web`, waits for
`/api/v1/health/ready` and `/healthz`, runs `smoke.sh`, then the **storage smoke inside the api container**:
put → get → presigned download through `S3_PUBLIC_ENDPOINT` → delete → bucket check. It ends with exit code 3
(and `deploy.sh` only warns) when the public endpoint is unreachable *from inside the host itself* — a DNS or
hairpin-NAT limitation of some networks — in which case download one file in a browser to confirm.

`deploy.sh` never removes volumes and never drops data; `restore.sh` restores into a new database unless
`--in-place` is confirmed interactively. Zero-downtime for a single host is approximated by compose
`stop_grace_period` and readiness gating (`web` only starts after `api` is healthy`).

Object storage can be checked at any time (no secrets are printed):

```bash
# private path + presigned download through the public endpoint (both networks; what deploy.sh runs)
docker compose -f infra/docker-compose.prod.yml --env-file infra/.env.prod exec -T api node /app/scripts/storage-smoke.mjs
# private path only (migration image, no egress): pass S3_PUBLIC_ENDPOINT= (empty) so the link is signed for S3_ENDPOINT
docker compose -f infra/docker-compose.prod.yml --env-file infra/.env.prod run --rm -e S3_PUBLIC_ENDPOINT= migrate \
  node ../../scripts/storage-smoke.mjs
```

Container hardening (Phase 8): `api` and `web` run with every capability dropped; nginx keeps only
`CHOWN/SETGID/SETUID/NET_BIND_SERVICE` (bind 443, write its config, drop to the `nginx` user) and may never gain new privileges
(`no-new-privileges`). Postgres, Redis and Garage publish no ports.

## 5. Database and seeds

```bash
docker compose -f infra/docker-compose.prod.yml --env-file infra/.env.prod run --rm migrate   # prisma migrate deploy
docker compose ... run --rm -e SEED_MODE=production migrate node --import tsx prisma/seed.ts     # reference content only
```
Development-only seed data is refused with `NODE_ENV=production`.

### First administrator (no default password exists)

```bash
docker compose -f infra/docker-compose.prod.yml --env-file infra/.env.prod \
  run --rm migrate node dist/scripts/create-invitation.js --email owner@example.com --name "Name" --role SUPER_ADMIN
```
The command prints a **single-use link** (72 h). Open it on the server's public domain, set a password and
enrol an authenticator app (TOTP); recovery codes are shown once. Further staff are invited from the admin
panel. Locally: `npm run admin:invite -w @raderah/api -- --email …`. Never paste the link into chats/tickets.

## 6. Troubleshooting

| Symptom | Cause / fix |
| --- | --- |
| `RadeRah API refused to start: Invalid environment configuration: …` | The list shows every bad variable; fix `.env.prod` and redeploy. |
| `api` unhealthy, `/health/ready` 503 `database: fail` | Postgres not ready or wrong `DATABASE_URL`/password; check `docker compose … logs postgres api`. |
| Web shows nginx default page / 404 on assets | Build failed; check `docker compose … logs web` and `curl -I https://<domain>/assets/…`. |
| CORS error in browser | `CORS_ORIGINS` must contain the exact `https://<domain>` origin (scheme + host, no path, no trailing slash). |
| Cookies not stored | `RR_TLS_ENABLED` must be true (production cookies are `Secure`, `__Host-` prefixed) and `COOKIE_DOMAIN` must be **empty** (the API refuses to boot otherwise). Never serve the API from another host than the SPA. |
| Wrong client IPs in audit / shared 429s | Only when a CDN or load balancer sits in front of nginx: add `set_real_ip_from <CDN ranges>; real_ip_header X-Forwarded-For;` to `infra/nginx/snippets/locations.conf` (or a trusted-proxy conf) and raise `TRUST_PROXY` to the number of hops — the bundled setup trusts exactly one hop (nginx). |
| 429 from nginx on login | `api_auth` limit (60/min per IP) — clients behind a large NAT may need a higher zone rate. |
| File downloads fail (`403 SignatureDoesNotMatch`, `404`, cert warning on `files.<domain>`) | The presigned link is valid only for `S3_PUBLIC_ENDPOINT`'s host: check the `files.` DNS A record, that the certificate includes that name (renew), and that the request reaches this host (no CDN rewriting `Host`). `GET https://files.<domain>/` must answer Garage's `403 AccessDenied` XML, never the SPA. |
| `deploy.sh: … variable references are not supported` | `.env.prod` contains `$` in a value — write the literal value in single quotes (`PASSWORD='a$b'`); the scripts never evaluate the file. |
| `deploy.sh` warns "object storage answers on the private network, but … was not reachable from inside the host" | Storage smoke exit 3: hairpin NAT/DNS from the host to its own public name. Verify a download in a browser; nothing to fix if it works. |
| `nginx -t` / `web` fails after a template change | Templates are rendered from `infra/nginx/templates-*/`; `RR_*` are the only substituted variables. The CI `docker` job runs `nginx -t` on the production TLS template with a self-signed certificate. |
