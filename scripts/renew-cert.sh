#!/usr/bin/env bash
# RadeRah TLS renewal — unattended Let's Encrypt renewal + nginx reload + alert.
# The certificate covers RR_SERVER_NAME and files.RR_SERVER_NAME; certbot stores the lineage under
# ./certbot/conf (=/etc/letsencrypt in the certbot container) which is also the web server's cert
# mount (/etc/nginx/certs/live/<domain>/…, see infra/nginx/templates-tls).
#
# Runs `certbot renew` inside the compose certbot service (webroot http-01 — the ACME location is
# served by BOTH nginx templates, so renewal works in HTTP mode and in TLS mode), reloads nginx only
# when something was actually renewed, and pings the dead-man's switch (HEALTHCHECK_PING_URL) so a
# failing renewal alerts by its silence — Let's Encrypt certificates expire 90 days after issuance.
#
# Cron (see docs/deployment.md §3): run twice daily. Certbot itself decides whether a renewal is due
# (it renews only within 30 days of expiry), so a frequent schedule is cheap and safe.
#   17 3,15 * * * deploy cd /opt/raderah && ./scripts/renew-cert.sh >> /var/log/raderah-renew.log 2>&1
set -euo pipefail
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=lib.sh
. "$SCRIPT_DIR/lib.sh"
require_cmd docker
require_cmd openssl
load_env_file "$ENV_FILE"
require_vars RR_SERVER_NAME RR_TLS_ENABLED

renew_ok=0
finish() { [ "$renew_ok" = 1 ] && healthcheck_ping ok "cert renewal check" || healthcheck_ping fail "cert renewal failed"; }
trap finish EXIT

log "certbot renew (both names, webroot http-01)"
out=$(compose --profile certbot run --rm certbot renew --webroot -w /var/www/certbot 2>&1) || {
  printf '%s\n' "$out" >&2
  die "certbot renew failed — the certificate is NOT renewed; fix the cause before expiry (logs above)"
}
printf '%s\n' "$out"

# "Certificate not yet due for renewal" → nothing changed on disk; otherwise nginx is given the new
# files without dropping connections (a plain restart would cut every active download in half)
if printf '%s\n' "$out" | grep -q 'Certificate not yet due for renewal'; then
  log "certificate not yet due for renewal — nothing to reload"
else
  log "reloading nginx with the renewed certificate"
  compose exec -T web nginx -s reload || die "renewal succeeded but nginx did not reload — run it by hand: docker compose … exec web nginx -s reload"
fi

# always prove what is actually served: the live expiry date, not certbot's exit code
if [ "${RR_TLS_ENABLED:-true}" = "true" ]; then
  days=0
  expiry=$(echo | openssl s_client -servername "$RR_SERVER_NAME" -connect "${RR_SERVER_NAME}:443" 2>/dev/null \
    | openssl x509 -noout -enddate 2>/dev/null | sed 's/notAfter=//')
  [ -n "$expiry" ] && days=$(( ($(date -d "$expiry" +%s) - $(date +%s)) / 86400 )) || true
  if [ "$days" -lt 21 ]; then
    die "the certificate served by nginx expires in ${days} days — renew now (certbot output above)"
  fi
  log "certificate healthy: served expiry in ${days} days"
fi
renew_ok=1
