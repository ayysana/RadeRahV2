#!/usr/bin/env bash
# RadeRah backup — logical PostgreSQL dump (custom format) + object storage (Garage volume) archive.
# A dump is only renamed to its final name after pg_dump succeeded and its table of contents parsed.
# Never deletes anything newer than BACKUP_RETENTION_DAYS. Restores: scripts/restore.sh (database),
# docs/backup-and-recovery.md (object storage).
# Usage: scripts/backup.sh            (env: BACKUP_DIR=./backups, BACKUP_RETENTION_DAYS=14, SKIP_STORAGE=1 to skip Garage)
set -euo pipefail
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=lib.sh
. "$SCRIPT_DIR/lib.sh"
require_cmd docker
load_env_file "$ENV_FILE"
require_vars POSTGRES_USER POSTGRES_DB
BACKUP_DIR="${BACKUP_DIR:-$ROOT_DIR/backups}"; RETENTION="${BACKUP_RETENTION_DAYS:-14}"
mkdir -p "$BACKUP_DIR"; chmod 700 "$BACKUP_DIR"
ts() { date -u +%Y%m%dT%H%M%SZ; }
STAMP=$(ts)

DUMP="$BACKUP_DIR/raderah-db-${STAMP}.dump"
log "dumping database ${POSTGRES_DB} → $DUMP"
# written under a temporary name: a dump that fails half-way never looks like a valid backup
compose exec -T postgres pg_dump -U "$POSTGRES_USER" -d "$POSTGRES_DB" -Fc --no-owner --no-acl > "$DUMP.partial" \
  || { rm -f "$DUMP.partial"; die "pg_dump failed — no backup was written"; }
[ -s "$DUMP.partial" ] || { rm -f "$DUMP.partial"; die "database dump is empty — no backup was written"; }
# the table of contents must parse (checked inside the postgres image: no pg_restore needed on the host)
compose exec -T postgres pg_restore --list < "$DUMP.partial" > /dev/null \
  || { rm -f "$DUMP.partial"; die "the dump is not a readable archive — no backup was written"; }
chmod 600 "$DUMP.partial" && mv "$DUMP.partial" "$DUMP"

if [ "${SKIP_STORAGE:-0}" != "1" ]; then
  ARCHIVE="$BACKUP_DIR/raderah-storage-${STAMP}.tgz"
  log "archiving object storage volume → $ARCHIVE (garage stopped for a consistent copy)"
  docker volume inspect raderah_garage-data >/dev/null 2>&1 || die "volume raderah_garage-data not found (compose project raderah)"
  compose stop garage > /dev/null 2>&1 || true
  trap 'compose start garage > /dev/null 2>&1 || true' EXIT # restarted whatever happens below
  # created inside the container (root reads the volume), readable, then renamed on the host
  docker run --rm -v "raderah_garage-data:/data:ro" -v "$BACKUP_DIR:/backup" alpine:3.21 \
    sh -c 'tar czf "/backup/$1.partial" -C /data . && chmod 644 "/backup/$1.partial"' sh "$(basename "$ARCHIVE")" > /dev/null \
    && mv "$ARCHIVE.partial" "$ARCHIVE"
  compose start garage > /dev/null 2>&1 && trap - EXIT
fi

log "pruning backups older than ${RETENTION} days"
find "$BACKUP_DIR" -maxdepth 1 -type f \( -name 'raderah-db-*.dump' -o -name 'raderah-storage-*.tgz' \) -mtime +"$RETENTION" -print -delete || true
log "backup complete"
