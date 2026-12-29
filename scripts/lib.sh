#!/usr/bin/env bash
# Shared helpers for RadeRah operations scripts. Source after setting defaults.
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"

log() { printf '\033[1;36m[raderah]\033[0m %s\n' "$*"; }
warn() { printf '\033[1;33m[raderah] warning:\033[0m %s\n' "$*" >&2; }
die() { printf '\033[1;31m[raderah] error:\033[0m %s\n' "$*" >&2; exit 1; }

require_cmd() { command -v "$1" >/dev/null 2>&1 || die "'$1' is required but not installed"; }

# infra/docker-compose.prod.yml + infra/.env.prod by default
ENV_FILE="${ENV_FILE:-$ROOT_DIR/infra/.env.prod}"
COMPOSE_FILE="$ROOT_DIR/infra/docker-compose.prod.yml"
cd "$ROOT_DIR"

compose() { docker compose -f "$COMPOSE_FILE" --env-file "$ENV_FILE" "$@"; }

load_env_file() {
  local f="$1"
  [ -f "$f" ] || die "environment file not found: $f"
  local perm
  perm=$(stat -c '%a' "$f" 2>/dev/null || stat -f '%Lp' "$f")
  case "$perm" in
    600|400) ;;
    *) warn "$f is readable by group/others (mode $perm); run: chmod 600 $f" ;;
  esac
  set -a
  # shellcheck disable=SC1090
  . "$f"
  set +a
}

# Usage: require_vars VAR1 VAR2 ...
require_vars() {
  local missing=()
  for v in "$@"; do
    [ -n "${!v:-}" ] || missing+=("$v")
  done
  [ ${#missing[@]} -eq 0 ] || die "missing required environment variables: ${missing[*]} (see docs/environment-variables.md)"
}

# Refuses obvious template placeholders in a production environment file.
refuse_placeholders() {
  local bad
  bad=$(grep -nE '(change-me|replace-with|CHANGEME|^DATABASE_URL=postgres(ql)?://[^:]+:[^@]*@postgres:5432/raderah$)' "$ENV_FILE" | grep -vE '^[0-9]+:#' | grep -E 'change-me|replace-with|CHANGEME' || true)
  [ -z "$bad" ] || die "template placeholders still present in $ENV_FILE:\n$bad"
}

wait_http() { # url expected_code attempts delay
  local url="$1" code="$2" attempts="${3:-60}" delay="${4:-2}"
  for _ in $(seq 1 "$attempts"); do
    if out=$(curl -sS -o /dev/null -w '%{http_code}' --max-time 5 "$url" 2>/dev/null) && [ "$out" = "$code" ]; then return 0; fi
    sleep "$delay"
  done
  die "timed out waiting for HTTP $code from $url (last: ${out:-no response})"
}

tag_rollback_images() {
  for svc in api web; do
    local current
    current=$(docker images -q "raderah-${svc}" 2>/dev/null | head -n1 || true)
    if [ -n "${current:-}" ]; then
      docker tag "$current" "raderah-${svc}:rollback"
      log "saved current ${svc} image (${current:0:12}) as raderah-${svc}:rollback"
    fi
  done
}
