#!/usr/bin/env bash
# RadeRah smoke checks against a running deployment: health/readiness, SPA, error envelope,
# TLS (when enabled), security headers. Usage: scripts/smoke.sh [base-url]   (default from .env.prod)
set -euo pipefail
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=lib.sh
. "$SCRIPT_DIR/lib.sh"
require_cmd curl
fail=0
check() { # name, condition-result (0/1), details
  if [ "$2" = "0" ]; then printf '  ✓ %s\n' "$1"; else printf '  ✗ %s — %s\n' "$1" "${3:-}"; fail=1; fi
}
[ -n "${1:-}" ] && BASE="$1" || { load_env_file "$ENV_FILE"; require_vars RR_SERVER_NAME RR_TLS_ENABLED
  scheme=https; [ "$RR_TLS_ENABLED" = "true" ] || scheme=http; BASE="$scheme://$RR_SERVER_NAME"; }
[ "${RR_TLS_ENABLED:-true}" = "true" ] || [ -n "${1:-}" ] || warn "TLS is disabled in $ENV_FILE (only valid for private smoke tests)"
log "smoke: $BASE"
code=$(curl -sS -o /dev/null -w '%{http_code}' "$BASE/api/v1/health/ready"); check "readiness 200" "$([ "$code" = 200 ] && echo 0 || echo 1)" "got $code"
code=$(curl -sS -o /dev/null -w '%{http_code}' "$BASE/api/v1/health"); check "liveness 200" "$([ "$code" = 200 ] && echo 0 || echo 1)" "got $code"
curl -sS "$BASE/" | grep -q 'رَدِ راه'; check "SPA served" "$?" ""
body=$(curl -sS "$BASE/api/v1/does-not-exist"); echo "$body" | grep -q '"error":{"code":"NOT_FOUND"'; check "API error envelope" "$?" "$body"
body=$(curl -sS "$BASE/api/v1/nothing"); echo "$body" | grep -q '"requestId"'; check "request id in errors" "$?" "$body"
headers=$(curl -sSI "$BASE/healthz"); echo "$headers" | grep -qi '^content-type: text/plain'; check "nginx /healthz" "$?" ""
if [ "$BASE" != "${BASE#https://}" ]; then
  echo "$headers" | grep -qi '^strict-transport-security'; check "HSTS header" "$?" ""
  days=$(echo | openssl s_client -servername "${BASE#https://}" -connect "${BASE#https://}":443 2>/dev/null | openssl x509 -noout -enddate 2>/dev/null | sed 's/notAfter=//' | while read -r d; do echo $(( ($(date -d "$d" +%s) - $(date +%s)) / 86400 )); done)
  [ "${days:-0}" -ge 14 ]; check "TLS certificate valid (≥14 days; ${days:-?} left)" "$?" "renew now"
  proto=$(echo | openssl s_client -servername "${BASE#https://}" -connect "${BASE#https://}":443 -tls1_2 2>/dev/null | grep -c 'Protocol  *: TLSv1.2')
  check "TLS 1.2 accepted" "$([ "$proto" -ge 1 ] && echo 0 || echo 1)" ""
  headers=$(curl -sSI "$BASE/"); echo "$headers" | grep -qi '^content-security-policy'; check "CSP header" "$?" ""
fi
[ "$fail" = "0" ] || die "smoke checks failed"
log "all smoke checks passed"
