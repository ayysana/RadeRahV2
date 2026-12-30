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
# secret can never become shell code. Keys are exported for the rest of the script and for compose —
# except keys that would override the script's own runtime environment (PATH etc.).
ENV_DENYLIST="PATH HOME SHELL PWD OLDPWD USER LOGNAME GROUPS HOSTNAME TERM MAIL SHLVL IFS PS1 SUDO_USER SUDO_UID SUDO_GID BASH BASHOPTS BASH_ENV ENV LANG LC_ALL LC_CTYPE TMPDIR"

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
    # a stray PATH=/HOME= in the env file must never replace the running script's environment
    case " $ENV_DENYLIST " in
      *" $key "*)
        warn "$f:$n: ignoring $key (reserved by the operating scripts)"
        ;;
      *) export "$key=$value" ;;
    esac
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
  for svc in api web migrate; do
    local current
    current=$(docker images -q "raderah-${svc}" 2>/dev/null | head -n1 || true)
    if [ -n "${current:-}" ]; then
      docker tag "$current" "raderah-${svc}:rollback"
      log "saved current ${svc} image (${current:0:12}) as raderah-${svc}:rollback"
    fi
  done
}

# Fails (or warns with `warn_only=1`) when the filesystem holding `path` has less than
# `min_mb` megabytes free: backups + build cache + images grow, and a full disk turns
# every failure into data loss (a half-written dump, a broken build).
check_disk_free() { # path min_mb [warn_only=0]
  local path="$1" min_mb="$2" warn_only="${3:-0}"
  local avail_kb
  avail_kb=$(df -Pk "$path" 2>/dev/null | awk 'NR==2 {print $4}')
  [ -n "$avail_kb" ] || { warn "check_disk_free: cannot stat $path"; return 0; }
  local avail_mb=$((avail_kb / 1024))
  if [ "$avail_mb" -lt "$min_mb" ]; then
    local msg="only ${avail_mb} MB free on the filesystem of ${path} (need ${min_mb} MB): prune backups / docker images / build cache"
    if [ "$warn_only" = "1" ]; then warn "$msg"; else die "$msg"; fi
  fi
  log "disk check: ${avail_mb} MB free on ${path} (≥ ${min_mb} MB)"
}

# Dead-man's-switch ping (Healthchecks.io-style): every cron job pings HEALTHCHECK_PING_URL on
# success and <url>/fail on failure, so a job that stops running entirely raises an alert by
# silence. Never fatal on its own — an unreachable monitor must not fail the operation itself.
healthcheck_ping() { # ok|fail  [context]
  local state="$1" context="${2:-}"
  local url="${HEALTHCHECK_PING_URL:-}"
  [ -n "$url" ] || return 0
  local target="$url"
  [ "$state" = "ok" ] || target="${url%/}/fail"
  if command -v curl >/dev/null 2>&1; then
    curl -sS --max-time 10 -o /dev/null "$target" 2>/dev/null || warn "healthcheck ping failed: $url"
  else
    warn "curl not found: cannot ping $url"
  fi
  [ -z "$context" ] || log "dead-man's switch notified ($state) — $context"
}
