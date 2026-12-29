#!/usr/bin/env bash
# RadeRah backup — logical PostgreSQL dump (custom format) + object storage (Garage volume) archive.
# Never deletes anything newer than BACKUP_RETENTION_DAYS. Restores: scripts/restore.sh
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

log "dumping database ${POSTGRES_DB} → ${BACKUP_DIR}/raderah-db-${STAMP}.dump"
compose exec -T postgres pg_dump -U "$POSTGRES_USER" -d "$POSTGRES_DB" -Fc --no-owner --no-acl > "$BACKUP_DIR/raderah-db-${STAMP}.dump"
[ -s "$BACKUP_DIR/raderah-db-${STAMP}.dump" ] || die "database dump is empty"
pg_restore --list "$BACKUP_DIR/raderah-db-${STAMP}.dump" >/dev/null 2>&1 || warn "pg_restore not available on the host; validate the dump on the server with: docker compose ... exec postgres pg_restore --list <dump>"

if [ "${SKIP_STORAGE:-0}" != "1" ]; then
  log "archiving object storage volume → ${BACKUP_DIR}/raderah-storage-${STAMP}.tgz"
  docker run --rm -v "raderah_garage-data:/data:ro" -v "$BACKUP_DIR:/backup" alpine:3.21 tar czf "/backup/raderah-storage-${STAMP}.tgz" -C /data . >/dev/null
fi

log "pruning backups older than ${RETENTION} days"
find "$BACKUP_DIR" -maxdepth 1 -type f \( -name 'raderah-db-*.dump' -o -name 'raderah-storage-*.tgz' \) -mtime +"$RETENTION" -print -delete || true
log "backup complete"
