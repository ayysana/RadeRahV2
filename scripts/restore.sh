#!/usr/bin/env bash
# RadeRah restore — restores a database dump taken by scripts/backup.sh.
#   Default (safe): restores into a NEW database `${POSTGRES_DB}_restored_<stamp>` and leaves the live database untouched.
#   --in-place: restores over the live database (destructive!) after stopping api/web and typing the database name.
# Usage: scripts/restore.sh <dump-file> [--in-place]
set -euo pipefail
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=lib.sh
. "$SCRIPT_DIR/lib.sh"
require_cmd docker
[ $# -ge 1 ] || die "usage: scripts/restore.sh <dump-file> [--in-place]"
DUMP="$1"; [ -f "$DUMP" ] || die "dump not found: $DUMP"
IN_PLACE="${2:-}"
load_env_file "$ENV_FILE"
require_vars POSTGRES_USER POSTGRES_DB

if [ "$IN_PLACE" = "--in-place" ]; then
  log "stopping application"
  compose stop api web
  printf 'This will overwrite database "%s" with the dump (every existing table in it is dropped first; the application is stopped). Type the database name to continue: ' "$POSTGRES_DB"
  read -r answer
  [ "$answer" = "$POSTGRES_DB" ] || die "confirmation mismatch — nothing was changed"
  compose exec -T postgres pg_restore -U "$POSTGRES_USER" -d "$POSTGRES_DB" --clean --if-exists --no-owner --no-acl < "$DUMP"
  log "restored in place; starting application"
  compose up -d api web
else
  TARGET="${POSTGRES_DB}_restored_$(date -u +%Y%m%d%H%M%S)"
  log "restoring into a new database ${TARGET} (live database untouched)"
  compose exec -T postgres createdb -U "$POSTGRES_USER" -T template0 "$TARGET"
  compose exec -T postgres pg_restore -U "$POSTGRES_USER" -d "$TARGET" --no-owner --no-acl < "$DUMP"
  log "done. Verify with: compose exec postgres psql -U $POSTGRES_USER -d $TARGET -c 'select count(*) from system_settings'"
  log "to switch the application over: set POSTGRES_DB=$TARGET in $ENV_FILE and run scripts/deploy.sh (or drop it later)"
fi
