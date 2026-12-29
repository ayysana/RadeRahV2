#!/usr/bin/env bash
# RadeRah application rollback — re-deploys the previously tagged images (raderah-api:rollback,
# raderah-web:rollback saved by deploy.sh). Database schema is NOT rolled back automatically:
# a migration that changed the schema may need `scripts/restore.sh` or a forward fix (see docs).
# Usage: scripts/rollback.sh [--to <image>]   (api and web are rolled back together)
set -euo pipefail
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=lib.sh
. "$SCRIPT_DIR/lib.sh"
require_cmd docker
load_env_file "$ENV_FILE"
for img in raderah-api:rollback raderah-web:rollback; do
  docker image inspect "$img" >/dev/null 2>&1 || die "rollback image $img not found (deploy.sh tags it before rebuilding)"
done
log "retagging rollback images as current"
docker tag raderah-api:rollback raderah-api:latest
docker tag raderah-web:rollback raderah-web:latest
compose up -d --no-build --no-deps api web
scheme=https; [ "${RR_TLS_ENABLED:-true}" = "true" ] || scheme=http
wait_http "$scheme://${RR_SERVER_NAME}/api/v1/health/ready" 200 60 3
log "rollback complete. If the API fails because of a newer schema, run scripts/restore.sh <dump> or redeploy."
