# Monitoring and alerting

The platform itself is fail-safe by design (`docker compose` restart policies, HEALTHCHECKs on `api`/`web`,
Postgres/Redis/Garage health-gated startup). **Nothing consumes an `unhealthy` container by itself, and no
component of this repo will tell you the site is down** — these three alarms close that gap. All of them are
host-side concerns; the application needs no changes for any of them.

## 1. Uptime probe (is the site serving?)

Either an external service (Healthchecks.io, UptimeRobot, …) or the bundled self-hosted one:

```bash
# brings up Uptime-Kuma on 127.0.0.1:3001 (profile "monitoring"; its data lives in the uptime-kuma-data volume)
docker compose -f infra/docker-compose.prod.yml --env-file infra/.env.prod --profile monitoring up -d uptime-kuma
ssh -L 3001:127.0.0.1:3001 deploy@<host>      # reach the UI through an SSH tunnel, then:
```
Configure in its UI (first run creates the admin account):
- monitor `https://<domain>/api/v1/health/ready` — expects HTTP 200; a 503 means a hard dependency
  (database/redis/storage) is failing, so the probe should alert on any non-200.
- monitor `https://<domain>/healthz` — nginx itself answering.
- add a notification channel (e-mail, Telegram, webhook) and test it.

## 2. Dead-man's switch (did the jobs run at all?)

Set `HEALTHCHECK_PING_URL` in `infra/.env.prod` (a Healthchecks.io check URL, or your self-hosted
Uptime-Kuma "push" monitor URL). Every operational cron job pings it:

| Job | Pings on success | Pings `<url>/fail` when |
| --- | --- | --- |
| `scripts/backup.sh` | backup complete | any step fails (dump, archive, verify) |
| `scripts/renew-cert.sh` | renewal check ran | certbot or the reload failed, or the served cert is near expiry |

Create one check per job in the monitor's UI and put each URL in the crontab entry's environment
(`HEALTHCHECK_PING_URL=… ./scripts/backup.sh`). A cron that stops running entirely (deleted crontab,
permission loss, full disk) then alerts **by its silence** — which is the failure mode that never
produces any other signal.

## 3. Disk space (the silent killer on a 40 GB host)

Backups, build cache and image history grow. `deploy.sh` and `backup.sh` both check headroom
(`DEPLOY_MIN_FREE_MB` default 4096, `BACKUP_MIN_FREE_MB` default 2048) and refuse/warn early. For
continuous watching, add a five-line cron:

```bash
sudo tee /etc/cron.d/raderah-disk <<'EOF'
# alert when the filesystem holding the app fills up (df threshold in percent)
*/10 * * * * deploy df -P /opt/raderah | awk 'NR==2 { gsub("%","",$5); if ($5+0 >= 85) print "raderah: disk at " $5 "% on /opt/raderah" }' >> /var/log/raderah-disk.log
EOF
```
…or point a disk-space monitor at the host (Uptime-Kuma agent, Netdata, …). When it fires:
`docker system df`, then prune dangling layers (`docker image prune`, automated after every deploy),
then decide whether older `:rollback` images may go — they are kept on purpose (`rollback.sh --to <tag>`).

## 4. API error rate

The API logs 5xx with a `requestId` (JSON access log for nginx, structured logs for the API). The cheapest
watch that actually pages someone:

```bash
# e.g. every 15 minutes: more than 10 5xx responses in the last 15 minutes → warn line in the log
*/15 * * * * deploy docker logs --since 15m raderah-api-1 2>&1 | grep -c 'status":5' | awk '$1 > 10 { print "raderah: " $1 " API 5xx in 15m" }' >> /var/log/raderah-errors.log
```
Wire the log file into your log shipper, or run the check from your monitoring stack. `Uptime-Kuma`
monitors of the two health endpoints above already cover total outages; this one catches brownouts.

## 5. CI must gate merges

The `ci.yml` jobs run on every push and pull request. Branch protection has to make them *required*
(Settings → Branches → Branch protection for `main` → require status checks): **Lockfile sync**,
**Lint, typecheck, format**, **Production builds**, **API tests (PostgreSQL 18 · Redis · Garage)**,
**End-to-end (Playwright · Chromium)**, **Web tests (Vitest)**, **Docker images & compose validation**,
**Dependency vulnerability audit**. The audit job fails on critical/high advisories in the *production*
dependency tree and Trivy fails on critical image findings — protection is what turns that into a gate.

## What is intentionally NOT here

Application-internal metrics (Prometheus exporters, Sentry) — the error envelope + requestId correlation and
the structured logs are the debugging path today; add an exporter when operational experience shows a need.
