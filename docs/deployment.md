# Deployment (production)

Target: a single Linux host (Ubuntu 24.04 / Debian 13) in Iran or nearby with Docker Engine + Compose v2,
2 vCPU / 4 GB RAM minimum, 40 GB SSD, DNS for `raderah.ir` (and `files.raderah.ir`) pointing to the host.
Programs must be reachable from Iran: all dependencies are self-hosted except the external providers
(SpotPlayer, SMS/SMTP/payment gateways) chosen by the operator.

## 1. Prerequisites

```bash
# on the server
curl -fsSL https://get.docker.com | sh          # Docker Engine with compose v2 plugin
sudo usermod -aG docker deploy                   # dedicated 'deploy' user (re-login afterwards)
sudo apt-get install -y rsync                    # for off-site backups
git clone https://github.com/ayysana/RadeRahV2.git /opt/raderah
cd /opt/raderah && git checkout main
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

Full list: `docs/environment-variables.md`. The API validates the same variables at boot (`config/env.ts`) —
and `scripts/deploy.sh` pre-flights exactly that validation inside the freshly built API image
(`node dist/src/scripts/check-config.js`) **before anything on the running stack is touched**, so a bad
`SMS_PROVIDER` fails the deploy instead of crash-looping the new API behind the old web container.

The scripts read `.env.prod` as **data** (never `source` it): `KEY=value`, `#` comments, inline comments after
unquoted values, matching quotes; `$` outside single quotes is refused (write such a secret in single quotes).

DNS: `raderah.ir` **and** `files.raderah.ir` → A records on this host. `S3_PUBLIC_ENDPOINT=https://files.<domain>`
is what presigned download links are signed for; nginx proxies that host to the object store
(`infra/nginx/templates-tls/default.conf.template`, `Host` preserved). The API reaches Garage on the private
compose network (`S3_ENDPOINT=http://garage:3900`) — accepted in production only together with an `https://`
public endpoint. The certificate must include both names (the `certbot` service requests both).

## 3. TLS certificate (Let's Encrypt, HTTP-01 webroot)

Both nginx templates serve `/.well-known/acme-challenge/` from the webroot (`/var/www/certbot`), so issuance
works while the stack runs in HTTP mode and renewal works afterwards. In HTTP mode `deploy.sh` publishes
80/443 **on 127.0.0.1 only** (`RR_BIND` in `docker-compose.prod.yml`) — a plaintext stack stays a private
smoke test, never a public plaintext API. For the first issuance either allow 80/tcp from your IP in the
firewall for a few minutes, or run the whole smoke round through an SSH tunnel.

```bash
# 1) first deploy in HTTP mode (publishes on 127.0.0.1 only — see above)
ALLOW_INSECURE_TLS=1 RR_TLS_ENABLED=false ./scripts/deploy.sh --skip-backup
# 2) set CERTBOT_EMAIL=you@example.com in infra/.env.prod (only this service uses it), then issue:
docker compose -f infra/docker-compose.prod.yml --env-file infra/.env.prod --profile certbot run --rm certbot
#    → ./certbot/conf/live/<domain>/{fullchain,privkey}.pem  — exactly where the TLS template loads them
# 3) switch to TLS and redeploy (RR_TLS_ENABLED=true in infra/.env.prod)
./scripts/deploy.sh
```
The certificate covers `RR_SERVER_NAME` **and** `files.RR_SERVER_NAME` (both `-d` names in the compose file), so
the `files.` DNS record must exist before issuing.

### Renewal is automated (a 90-day certificate is a guaranteed outage if anyone has to remember it)

```bash
# install the cron entry (root writes it, it runs as the deploy user):
sudo tee /etc/cron.d/raderah-renew <<'EOF'
# TLS renewal twice daily (certbot only renews within 30 days of expiry, so this is cheap)
17 3,15 * * * deploy cd /opt/raderah && ./scripts/renew-cert.sh >> /var/log/raderah-renew.log 2>&1
EOF
sudo touch /var/log/raderah-renew.log && sudo chown deploy:deploy /var/log/raderah-renew.log
```
`scripts/renew-cert.sh` runs `certbot renew` through the compose service, reloads nginx only when a
certificate actually changed, verifies the *served* expiry date (not just certbot's exit code) and pings the
dead-man's switch (`HEALTHCHECK_PING_URL`, see `docs/monitoring.md`) — a silently failing renewal alerts by
its absence. Manually at any time: `./scripts/renew-cert.sh`.

## 4. Deploy / rollback

```bash
./scripts/deploy.sh              # validate env → compose config → disk headroom → backup → build api+web+migrate
                                 # → config pre-flight in the new image → migrate → up → health → smoke → storage smoke
./scripts/rollback.sh            # previous images (raderah-api:rollback / raderah-web:rollback)
./scripts/rollback.sh --to <tag>  # any earlier tagged pair, e.g. --to git-7238aff
./scripts/smoke.sh [base-url]    # readiness, SPA, error envelope, HSTS/CSP, TLS validity
```

`deploy.sh` in order: validates the env file (required keys, no `change-me` placeholders, no wildcard CORS, HTTPS
mandatory), renders `docker compose config`, checks disk headroom, backs up the database (refuses to continue if
that fails), tags the current images as `:rollback`, builds **api, web and migrate** (an unbuilt migrate image
would silently skip new migrations), pre-flights the API's environment validation inside the new image, runs
`prisma migrate deploy`, starts `api`/`web`, waits for `/api/v1/health/ready` and `/healthz`, runs `smoke.sh`,
then the **storage smoke inside the api container**: put → get → presigned download through
`S3_PUBLIC_ENDPOINT` → delete → bucket check. It ends with exit code 3 (and `deploy.sh` only warns) when the
public endpoint is unreachable *from inside the host itself* — a DNS or hairpin-NAT limitation of some
networks — in which case download one file in a browser to confirm. After a successful deploy, dangling
(untagged) image layers are pruned; the `:rollback` tags and every older tagged image are kept on purpose.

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
(`no-new-privileges`). Postgres, Redis and Garage publish no ports. Every service carries explicit CPU/memory
limits (`deploy.resources`) so one runaway service cannot starve the rest on a 4 GB host.

### Staging before production (highly recommended)

The single-host path is CI → production; every "first real run" (certbot, Garage, migrations against real
data, gateway callbacks) then happens *in production*. A second compose project on the same host is enough
for a full dress rehearsal:

```bash
git clone https://github.com/ayysana/RadeRahV2.git /opt/raderah-staging && cd /opt/raderah-staging
cp infra/.env.prod.example infra/.env.prod   # different RR_SERVER_NAME (e.g. staging.raderah.ir), throwaway secrets,
                                            # PAYMENT_SANDBOX=true + the gateway's sandbox credentials where offered
# staging owns its own ports: the compose "web" service binds 0.0.0.0:80/443, so on one host either
# firewall it to your IP, or edit the ports block to 8080:80/8443:443 in infra/docker-compose.prod.yml
./scripts/deploy.sh
```
Run the whole runbook there once: certbot issuance, storage smoke, `backup.sh` **and a restore into a scratch
database** (see `docs/backup-and-recovery.md`), then the smoke checks. Record that the drill happened.

## 5. Database and seeds

```bash
docker compose -f infra/docker-compose.prod.yml --env-file infra/.env.prod run --rm migrate   # prisma migrate deploy
docker compose ... run --rm -e SEED_MODE=production migrate node --import tsx prisma/seed.ts     # reference content only
```
Development-only seed data is refused with `NODE_ENV=production`.

Since the content update of 2026-12-31 `scripts/deploy.sh` runs the second command itself right after
`migrate deploy` (non-fatal: a failure is reported and can be re-run). It matters because new reference
content is delivered by the seed, not by migrations: the two extra reference branches and the contact e-mail
are covered by the migration, while **the four educational packages** (ZIP bundles bundled in the api image)
and the automotive topics are written by the seed — the packages straight into object storage (S3
credentials from `.env.prod`), from where `GET /files/:id/download` serves them. With Garage reachable on the
private network this needs no extra step; the files survive re-deploys because the bucket is a volume.

Roomit: once the real Roomit domain is confirmed, add `ROOMIT_ALLOWED_HOSTS=<host>` to `.env.prod` so that
only links on that host can be stored for a course and handed to enrolled learners. Until real links are
stored in the admin panel, the site shows «به‌زودی» for every class link.

### First administrator (no default password exists)

```bash
docker compose -f infra/docker-compose.prod.yml --env-file infra/.env.prod \
  run --rm migrate node dist/scripts/create-invitation.js --email owner@example.com --name "Name" --role SUPER_ADMIN
```
The command prints a **single-use link** (72 h). Open it on the server's public domain, set a password and
enrol an authenticator app (TOTP); recovery codes are shown once. Further staff are invited from the admin
panel. Locally: `npm run admin:invite -w @raderah/api -- --email …`. Never paste the link into chats/tickets.

## 6. Host hardening checklist

```bash
sudo apt-get install -y unattended-upgrades && sudo dpkg-reconfigure -plow unattended-upgrades  # automatic security updates
sudo tee /etc/docker/daemon.json <<'EOF'
{ "log-driver": "json-file", "log-opts": { "max-size": "50m", "max-file": "5" } }
EOF
sudo systemctl restart docker        # rotate container logs (json-file logs otherwise grow forever)
```

Docker's published ports are wired by its own iptables chain and **bypass `ufw`/nftables INPUT rules** — treat
`0.0.0.0` published ports as open regardless of the firewall; that is why the HTTP-mode first deploy binds
127.0.0.1 and why TLS should be switched on immediately after issuance. Images are tag-pinned (not
digest-pinned); Trivy scans them in CI and Dependabot proposes base-image bumps (`docker` ecosystem).
`docker image prune` is intentionally *not* automated beyond dangling layers — rollback history is worth the
disk (see `docs/monitoring.md` for the disk-space alarm).

## 7. Monitoring

An uptime probe, a disk-space alarm and a dead-man's switch for every cron job — see `docs/monitoring.md`.
None of them is optional for an unattended production host; the compose file ships an optional
`--profile monitoring` (Uptime-Kuma) to make the uptime part a five-minute setup.

## 8. Troubleshooting

| Symptom | Cause / fix |
| --- | --- |
| `RadeRah API refused to start: Invalid environment configuration: …` | The list shows every bad variable; fix `.env.prod` and redeploy. `deploy.sh` now refuses the same values *before* the stack is touched, so this should only appear when the API is started by hand. |
| `api` unhealthy, `/health/ready` 503 `database: fail` | Postgres not ready or wrong `DATABASE_URL`/password; check `docker compose … logs postgres api`. |
| Web shows nginx default page / 404 on assets | Build failed; check `docker compose … logs web` and `curl -I https://<domain>/assets/…`. |
| CORS error in browser | `CORS_ORIGINS` must contain the exact `https://<domain>` origin (scheme + host, no path, no trailing slash). |
| Cookies not stored | `RR_TLS_ENABLED` must be true (production cookies are `Secure`, `__Host-` prefixed) and `COOKIE_DOMAIN` must be **empty** (the API refuses to boot otherwise). Never serve the API from another host than the SPA. |
| Wrong client IPs in audit / shared 429s | Only when a CDN or load balancer sits in front of nginx: add `set_real_ip_from <CDN ranges>; real_ip_header X-Forwarded-For;` to `infra/nginx/snippets/locations.conf` (or a trusted-proxy conf) and raise `TRUST_PROXY` to the number of hops — the bundled setup trusts exactly one hop (nginx). |
| 429 from nginx on login | `api_auth` limit (60/min per IP) — clients behind a large NAT may need a higher zone rate. |
| File downloads fail (`403 SignatureDoesNotMatch`, `404`, cert warning on `files.<domain>`) | The presigned link is valid only for `S3_PUBLIC_ENDPOINT`'s host: check the `files.` DNS A record, that the certificate includes that name (renew), and that the request reaches this host (no CDN rewriting `Host`). `GET https://files.<domain>/` must answer Garage's `403 AccessDenied` XML, never the SPA. |
| `deploy.sh: … variable references are not supported` | `.env.prod` contains `$` in a value — write the literal value in single quotes (`PASSWORD='a$b'`); the scripts never evaluate the file. |
| `deploy.sh` warns "object storage answers on the private network, but … was not reachable from inside the host" | Storage smoke exit 3: hairpin NAT/DNS from the host to its own public name. Verify a download in a browser; nothing to fix if it works. |
| `nginx -t` / `web` fails after a template change | Templates are rendered from `infra/nginx/templates-*/`; `RR_*` are the only substituted variables. The CI `docker` job runs `nginx -t` on the production TLS template with a self-signed certificate laid out exactly like certbot writes it (`live/<domain>/`). |
| New migrations "not applied" after a release | Never again: `deploy.sh` builds the `migrate` image together with `api`/`web`. If you see drift anyway: `docker compose … run --rm --build migrate`. |
| Certificate expired / `renew-cert.sh` fails | Check `/var/log/raderah-renew.log`, then run `./scripts/renew-cert.sh` by hand and read its output; the ACME location is served by both templates, so renewal works in any TLS mode. |
