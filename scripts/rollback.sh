#!/usr/bin/env bash
# RadeRah application rollback — re-deploys the previously tagged images (raderah-api:rollback,
# raderah-web:rollback saved by deploy.sh). Database schema is NOT rolled back automatically:
# a migration that changed the schema may need `scripts/restore.sh` or a forward fix (see docs).
# Usage: scripts/rollback.sh            roll back api+web together to the saved :rollback images
#        scripts/rollback.sh --to <tag> roll back api+web together to raderah-<svc>:<tag>
#                                        (e.g. --to git-7238aff — docker images lists the tags)
set -euo pipefail
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=lib.sh
. "$SCRIPT_DIR/lib.sh"
require_cmd docker
TAG=""
case "${1:-}" in
  "") ;;
  --to)
    [ $# -ge 2 ] || die "--to needs an image tag (e.g. --to git-7238aff)"
    TAG="$2"; shift 2
    [ $# -eq 0 ] || die "unknown option: $1"
    ;;
  -h|--help) sed -n '2,8p' "$0"; exit 0 ;;
  *) die "unknown option: $1 (usage: scripts/rollback.sh [--to <tag>])" ;;
esac
load_env_file "$ENV_FILE"

if [ -n "$TAG" ]; then
  log "rolling api and web back to images tagged '$TAG'"
  for svc in api web; do
    docker image inspect "raderah-${svc}:${TAG}" >/dev/null 2>&1 \
      || die "image raderah-${svc}:${TAG} not found (docker images 'raderah-*' lists what exists)"
    docker tag "raderah-${svc}:${TAG}" "raderah-${svc}:latest"
  done
else
  for img in raderah-api:rollback raderah-web:rollback; do
    docker image inspect "$img" >/dev/null 2>&1 || die "rollback image $img not found (deploy.sh tags it before rebuilding)"
  done
  log "retagging rollback images as current"
  docker tag raderah-api:rollback raderah-api:latest
  docker tag raderah-web:rollback raderah-web:latest
fi
compose up -d --no-build --no-deps api web
scheme=https; [ "${RR_TLS_ENABLED:-true}" = "true" ] || scheme=http
host_for_curl="$RR_SERVER_NAME"; [ "$scheme" = "https" ] || host_for_curl="127.0.0.1"
wait_http "$scheme://$host_for_curl/api/v1/health/ready" 200 60 3
log "rollback complete. If the API fails because of a newer schema, run scripts/restore.sh <dump> or redeploy."
