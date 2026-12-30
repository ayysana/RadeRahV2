#!/usr/bin/env bash
# RadeRah smoke checks against a running deployment: health/readiness, SPA, error envelope,
# TLS (when enabled), security headers. Usage: scripts/smoke.sh [base-url]   (default from .env.prod)
#
# Every check captures its result BEFORE printing: a failing curl under set -e used to abort the
# script at the offending line, so the ✗ line with its diagnostics was never printed (§7).
set -euo pipefail
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=lib.sh
. "$SCRIPT_DIR/lib.sh"
require_cmd curl
fail=0
check() { # name, condition-result (0/1), details
  if [ "$2" = "0" ]; then printf '  ✓ %s\n' "$1"; else printf '  ✗ %s — %s\n' "$1" "${3:-}"; fail=1; fi
}
# captures output+exit code of a command without letting set -e kill the script first
grab() { # sets OUT and RC
  set +e; OUT=$("$@" 2>&1); RC=$?; set -e
}
[ -n "${1:-}" ] && BASE="$1" || { load_env_file "$ENV_FILE"; require_vars RR_SERVER_NAME RR_TLS_ENABLED
  scheme=https; [ "$RR_TLS_ENABLED" = "true" ] || scheme=http; BASE="$scheme://$RR_SERVER_NAME"; }
[ "${RR_TLS_ENABLED:-true}" = "true" ] || [ -n "${1:-}" ] || warn "TLS is disabled in $ENV_FILE (only valid for private smoke tests)"
log "smoke: $BASE"

grab curl -sS -o /dev/null -w '%{http_code}' "$BASE/api/v1/health/ready"
check "readiness 200" "$([ "$OUT" = 200 ] && echo 0 || echo 1)" "got $OUT"
grab curl -sS -o /dev/null -w '%{http_code}' "$BASE/api/v1/health"
check "liveness 200" "$([ "$OUT" = 200 ] && echo 0 || echo 1)" "got $OUT"

grab curl -sS "$BASE/"
check "SPA served" "$(echo "$OUT" | grep -q 'رَدِ راه' && echo 0 || echo 1)" "${OUT:0:120}"
grab curl -sS "$BASE/api/v1/does-not-exist"
check "API error envelope" "$(echo "$OUT" | grep -q '"error":{"code":"NOT_FOUND"' && echo 0 || echo 1)" "${OUT:0:120}"
grab curl -sS "$BASE/api/v1/nothing"
check "request id in errors" "$(echo "$OUT" | grep -q '"requestId"' && echo 0 || echo 1)" "${OUT:0:120}"
grab curl -sSI "$BASE/healthz"
check "nginx /healthz" "$(echo "$OUT" | grep -qi '^content-type: text/plain' && echo 0 || echo 1)" "${OUT:0:120}"

if [ "$BASE" != "${BASE#https://}" ]; then
  check "HSTS header" "$(echo "$OUT" | grep -qi '^strict-transport-security' && echo 0 || echo 1)" "$BASE/healthz headers"
  grab bash -c "echo | openssl s_client -servername '${BASE#https://}' -connect '${BASE#https://}':443 2>/dev/null | openssl x509 -noout -enddate 2>/dev/null | sed 's/notAfter=//'"
  days=0; [ -n "$OUT" ] && days=$(( ($(date -d "$OUT" +%s) - $(date +%s)) / 86400 )) || true
  [ "$days" -ge 14 ]; check "TLS certificate valid (≥14 days; ${days} left)" "$?" "renew now"
  grab bash -c "echo | openssl s_client -servername '${BASE#https://}' -connect '${BASE#https://}':443 -tls1_2 2>/dev/null | grep -c 'Protocol  *: TLSv1.2'"
  check "TLS 1.2 accepted" "$([ "${OUT:-0}" -ge 1 ] && echo 0 || echo 1)" ""
  grab curl -sSI "$BASE/"
  check "CSP header" "$(echo "$OUT" | grep -qi '^content-security-policy' && echo 0 || echo 1)" "$BASE/ headers"
fi
[ "$fail" = "0" ] || die "smoke checks failed"
log "all smoke checks passed"
