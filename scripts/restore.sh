#!/usr/bin/env bash
# RadeRah restore — restores a database dump taken by scripts/backup.sh.
#   Default (safe): restores into a NEW database `${POSTGRES_DB}_restored_<stamp>` and leaves the live database untouched.
#   --in-place: restores over the live database (destructive!) after stopping api/web and typing the database name.
# Encrypted backups (BACKUP_GPG_RECIPIENT): pass the .gpg file; it is decrypted to a temporary file
# (mode 600) which is removed afterwards. The private key must be present on this host (gpg --import).
# Usage: scripts/restore.sh <dump-file[.gpg]> [--in-place]
set -euo pipefail
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=lib.sh
. "$SCRIPT_DIR/lib.sh"
require_cmd docker
[ $# -ge 1 ] || die "usage: scripts/restore.sh <dump-file[.gpg]> [--in-place]"
DUMP="$1"; [ -f "$DUMP" ] || die "dump not found: $DUMP"
IN_PLACE="${2:-}"
load_env_file "$ENV_FILE"
require_vars POSTGRES_USER POSTGRES_DB

TMP_DECRYPT=""
cleanup() { [ -n "$TMP_DECRYPT" ] && rm -f "$TMP_DECRYPT"; }
trap cleanup EXIT

if [[ "$DUMP" == *.gpg ]]; then
  require_cmd gpg
  log "decrypting ${DUMP##*/} (the plaintext is a temporary file, removed after the restore)"
  TMP_DECRYPT="$(mktemp "${DUMP%.gpg}.XXXXXX")"
  chmod 600 "$TMP_DECRYPT"
  gpg --batch --yes --decrypt --output "$TMP_DECRYPT" "$DUMP" || die "decrypting failed — is the backup key imported on this host?"
  DUMP="$TMP_DECRYPT"
fi

# the backup taken next to this dump records the images that produced it; restoring under different
# (newer) images is the failure mode the runbook warns about — say it before anything is touched
warn_images_if_mismatched() { # manifest file
  local manifest="$1"
  [ -f "$manifest" ] || return 0
  local mismatch=0
  while IFS='=' read -r key value; do
    case "$key" in
      image_api|image_web|image_migrate)
        live="$(docker images -q "raderah-${key#image_}" 2>/dev/null | head -n1 || true)"
        if [ -n "${live:-}" ] && [ "$live" != "$value" ] && [ "$value" != "unknown" ]; then
          warn "the running ${key#image_} image ($live) is not the one that produced this backup (${value})"
          mismatch=1
        fi
        ;;
    esac
  done < "$manifest"
  if [ "$mismatch" = 1 ]; then
    warn "restoring this dump under the current (newer) images can fail on schema drift — the runbook:"
    warn "  redeploy the release that matches the backup first (git checkout <its commit> && ./scripts/deploy.sh), or run scripts/rollback.sh"
  fi
}
BASE="$(basename "$DUMP")"; BASE="${BASE%.dump*}"
warn_images_if_mismatched "$(dirname "$DUMP")/raderah-manifest-$(echo "$BASE" | sed 's/^raderah-db-//').txt"

if [ "$IN_PLACE" = "--in-place" ]; then
  log "stopping application"
  compose stop api web
  printf 'This will overwrite database "%s" with the dump (every object contained in the dump replaces what is in the live database; the application is stopped). Type the database name to continue: ' "$POSTGRES_DB"
  read -r answer
  [ "$answer" = "$POSTGRES_DB" ] || die "confirmation mismatch — nothing was changed"
  compose exec -T postgres pg_restore -U "$POSTGRES_USER" -d "$POSTGRES_DB" --clean --if-exists --no-owner --no-acl < "$DUMP"
  log "restored in place; starting application (only after the image check above was accepted)"
  compose up -d --no-build api web
else
  TARGET="${POSTGRES_DB}_restored_$(date -u +%Y%m%d%H%M%S)"
  log "restoring into a new database ${TARGET} (live database untouched)"
  compose exec -T postgres createdb -U "$POSTGRES_USER" -T template0 "$TARGET"
  compose exec -T postgres pg_restore -U "$POSTGRES_USER" -d "$TARGET" --no-owner --no-acl < "$DUMP"
  log "done. Verify with: docker compose -f $COMPOSE_FILE --env-file $ENV_FILE exec postgres psql -U $POSTGRES_USER -d $TARGET -c 'select count(*) from system_settings'"
  log "to switch the application over: set POSTGRES_DB=$TARGET in $ENV_FILE and run scripts/deploy.sh (or drop it later)"
  log "before switching over, confirm the running images match the backup's manifest above — see docs/backup-and-recovery.md"
fi
