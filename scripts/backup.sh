#!/usr/bin/env bash
# RadeRah backup — logical PostgreSQL dump (custom format) + object storage (Garage volume) archive.
# A dump is only renamed to its final name after pg_dump succeeded and its table of contents parsed.
# Never deletes anything newer than BACKUP_RETENTION_DAYS. Restores: scripts/restore.sh (database),
# docs/backup-and-recovery.md (object storage).
# Usage: scripts/backup.sh
#   env: BACKUP_DIR=./backups  BACKUP_RETENTION_DAYS=14  SKIP_STORAGE=1 (skip the Garage archive)
#        BACKUP_GPG_RECIPIENT=<key id>  encrypt both artifacts (restore.sh decrypts)
#        BACKUP_OFFSITE_CMD='…'  run per artifact with the file path in $1 (e.g. an rsync one-liner)
#        HEALTHCHECK_PING_URL=https://hc-ping.com/<uuid>  dead-man's switch: pinged on success,
#        <url>/fail on failure — a backup that stops running alerts by its silence (docs/monitoring.md)
set -euo pipefail
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=lib.sh
. "$SCRIPT_DIR/lib.sh"
require_cmd docker
load_env_file "$ENV_FILE"
require_vars POSTGRES_USER POSTGRES_DB
BACKUP_DIR="${BACKUP_DIR:-$ROOT_DIR/backups}"; RETENTION="${BACKUP_RETENTION_DAYS:-14}"
mkdir -p "$BACKUP_DIR"; chmod 700 "$BACKUP_DIR"

GPG_RECIPIENT="${BACKUP_GPG_RECIPIENT:-}"

# one EXIT handler: Garage is always restarted after a stopped-for-copy backup, and the dead-man's
# switch is pinged only when the whole backup succeeded (fail ping otherwise; never fatal itself)
garage_stopped=0
backup_ok=0
finish() {
  if [ "$garage_stopped" = 1 ]; then compose start garage > /dev/null 2>&1 || true; fi
  if [ "$backup_ok" = 1 ]; then healthcheck_ping ok "backup complete"; else healthcheck_ping fail "backup incomplete"; fi
}
trap finish EXIT

ts() { date -u +%Y%m%dT%H%M%SZ; }
STAMP=$(ts)

# the dump plus the object-storage archive must both fit — check up front, warn loudly when tight
check_disk_free "$BACKUP_DIR" "${BACKUP_MIN_FREE_MB:-2048}" 1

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
  garage_stopped=1
  # created inside the container (root reads the volume), then renamed on the host — mode 600: this
  # archive holds every uploaded file, exactly like the dump it must never be group-readable.
  # Two statements on purpose, never `docker run … && mv …`: under set -e the failing left side of an
  # && chain does not abort the script — a broken archive was silently swallowed, "backup complete"
  # printed, and the leftover .partial never pruned (it did not match the retention glob).
  if ! docker run --rm -v "raderah_garage-data:/data:ro" -v "$BACKUP_DIR:/backup" alpine:3.21 \
      sh -c 'tar czf "/backup/$1.partial" -C /data . && chmod 600 "/backup/$1.partial"' sh "$(basename "$ARCHIVE")" > /dev/null; then
    rm -f "$ARCHIVE.partial"
    die "archiving the object-storage volume failed — no storage backup was written"
  fi
  [ -s "$ARCHIVE.partial" ] || { rm -f "$ARCHIVE.partial"; die "the object-storage archive is empty — no storage backup was written"; }
  mv "$ARCHIVE.partial" "$ARCHIVE"
  compose start garage > /dev/null 2>&1 || true
  garage_stopped=0
fi

if [ -n "$GPG_RECIPIENT" ]; then
  log "encrypting backups for recipient ${GPG_RECIPIENT} (BACKUP_GPG_RECIPIENT)"
  require_cmd gpg
  encrypt_file() { # plain path → plain.gpg (plaintext removed; restore.sh decrypts)
    local plain="$1"
    gpg --batch --yes --trust-model always --encrypt --recipient "$GPG_RECIPIENT" --output "${plain}.gpg" "$plain" \
      || { rm -f "${plain}.gpg"; die "encrypting $(basename "$plain") failed — the plaintext backup is kept"; }
    rm -f "$plain"
    chmod 600 "${plain}.gpg"
  }
  for plain in "$DUMP" "$BACKUP_DIR/raderah-storage-${STAMP}.tgz"; do
    [ -f "$plain" ] || continue
    encrypt_file "$plain"
  done
  DUMP="${DUMP}.gpg"
fi

# a manifest next to the dump records the images that produced this state — restore.sh warns when
# the live deployment does not match it (restoring an older dump under a newer image is exactly the
# mismatch docs/backup-and-recovery.md §Restore says to avoid)
MANIFEST="$BACKUP_DIR/raderah-manifest-${STAMP}.txt"
{
  echo "stamp=$STAMP"
  echo "date=$(date -u +%Y-%m-%dT%H:%M:%SZ)"
  echo "git_sha=${GIT_SHA:-$(git -C "$ROOT_DIR" rev-parse --short HEAD 2>/dev/null || echo unknown)}"
  for svc in api web migrate; do
    echo "image_${svc}=$(docker images -q "raderah-${svc}" 2>/dev/null | head -n1 || echo unknown)"
  done
} > "$MANIFEST"
chmod 600 "$MANIFEST"

# off-site copy (the strongest anti-ransomware/anti-fat-finger control): BACKUP_OFFSITE_CMD runs
# once per artifact with the file path as $1 — e.g.
#   BACKUP_OFFSITE_CMD='rsync -a "$1" backups@example.org:/srv/raderah/'
# A failure is warned about, not fatal: a local backup plus a failed copy beats no backup at all.
if [ -n "${BACKUP_OFFSITE_CMD:-}" ]; then
  log "copying backups off-site (BACKUP_OFFSITE_CMD)"
  for f in "$DUMP" "$BACKUP_DIR/raderah-storage-${STAMP}.tgz" "$BACKUP_DIR/raderah-storage-${STAMP}.tgz.gpg"; do
    [ -f "$f" ] || continue
    if ! bash -c "$BACKUP_OFFSITE_CMD" raderah-offsite "$f"; then
      warn "off-site copy of $(basename "$f") failed — this backup exists only on this host (docs/backup-and-recovery.md)"
    fi
  done
fi

log "pruning backups older than ${RETENTION} days"
# final names AND abandoned .partial/.gpg debris: an interrupted run must never leave anything behind
find "$BACKUP_DIR" -maxdepth 1 -type f \( -name 'raderah-db-*.dump*' -o -name 'raderah-storage-*.tgz*' -o -name 'raderah-manifest-*.txt' \) \
  -mtime +"$RETENTION" -print -delete 2>/dev/null || true
log "backup complete"
backup_ok=1
