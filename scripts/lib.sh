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

# Reads an env file the way docker compose does (`--env-file`): KEY=value lines, comments, inline
# comments after unquoted values, matching quotes stripped. Values are NEVER evaluated: no variable
# expansion, no command substitution (a `$` outside single quotes is refused with a hint), so a
# secret can never become shell code. Keys are exported for the rest of the script and for compose.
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
  local n=0 line key raw value rest quoted
  local re_single="^'([^']*)'(.*)"\$ # … then an unquoted $ ends each pattern (a quoted \\$ would match a literal dollar)
  local re_double='^"(([^\"\\]|\\.)*)"(.*)'\$
  local re_bare='^([^[:space:]]*)([[:space:]]+#.*)?'\$
  while IFS= read -r line || [ -n "$line" ]; do
    n=$((n + 1))
    line="${line%$'\r'}"
    [[ -z "$line" || "$line" =~ ^[[:space:]]*# ]] && continue
    [[ "$line" =~ ^[[:space:]]*export[[:space:]]+ ]] && line="${line#*export}"
    [[ "$line" =~ ^[[:space:]]*([A-Za-z_][A-Za-z0-9_]*)=(.*)$ ]] || die "$f:$n: expected KEY=value"
    key="${BASH_REMATCH[1]}"
    raw="${BASH_REMATCH[2]}"
    if [[ "$raw" =~ $re_single ]]; then                      # single quotes: everything literal
      value="${BASH_REMATCH[1]}"; rest="${BASH_REMATCH[2]}"
    elif [[ "$raw" =~ $re_double ]]; then                    # double quotes: \" \\ \n escapes
      quoted="${BASH_REMATCH[1]}"; rest="${BASH_REMATCH[3]}"
      value="${quoted//'\"'/\"}"
      [[ "$value" == *'\$'* ]] && die "$f:$n: $key: \\\$ in a double-quoted value is not supported — use single quotes"
      [[ "$value" == *'$'* ]] && die "$f:$n: $key: variable references are not supported — write the literal value in single quotes"
      printf -v value '%b' "$value"
    else                                                     # unquoted: a space + # starts an inline comment
      [[ "$raw" == [\"\']* ]] && die "$f:$n: $key: unterminated quote"
      [[ "$raw" == *'$'* ]] && die "$f:$n: $key: variable references are not supported — write the literal value in single quotes"
      [[ "$raw" =~ $re_bare ]] || die "$f:$n: $key: unquoted values cannot contain spaces — quote them"
      value="${BASH_REMATCH[1]}"; rest="${BASH_REMATCH[2]:-}"
    fi
    [[ "${rest:-}" =~ ^[[:space:]]*(#.*)?$ ]] || die "$f:$n: $key: unexpected text after the value: $rest"
    export "$key=$value"
  done < "$f"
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
  bad=$(grep -nE '^[[:space:]]*[A-Za-z_][A-Za-z0-9_]*=[^#]*(change-me|replace-with|CHANGEME)' "$ENV_FILE" || true)
  [ -z "$bad" ] || die "template placeholders still present in $ENV_FILE — replace every change-me value with a real secret:
$bad"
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
