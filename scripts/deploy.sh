#!/usr/bin/env bash
# RadeRah production deploy — safe by design:
#   1) validates the environment file (required keys, no placeholders, no wildcard CORS)
#   2) validates compose rendering, 3) backs up the database, 4) builds images (keeps rollback tags),
#   5) pre-flights the API's own environment validation inside the freshly built image,
#   6) runs migrations (prisma migrate deploy) and the idempotent production seed (reference
#      content + the four reference educational packages into object storage), 7) starts services and waits for readiness,
#   8) runs the HTTP smoke checks, 9) the object-storage smoke inside the api container
#      (put → get → presigned download through S3_PUBLIC_ENDPOINT → delete). Never removes volumes, never drops data.
#
# Usage: scripts/deploy.sh [--skip-backup] [--skip-build]
set -euo pipefail
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=lib.sh
. "$SCRIPT_DIR/lib.sh"

SKIP_BACKUP=0; SKIP_BUILD=0
for arg in "$@"; do
  case "$arg" in
    --skip-backup) SKIP_BACKUP=1 ;;
    --skip-build) SKIP_BUILD=1 ;;
    -h|--help) sed -n '2,10p' "$0"; exit 0 ;;
    *) die "unknown option $arg" ;;
  esac
done

require_cmd docker; require_cmd curl
docker compose version >/dev/null 2>&1 || die "docker compose v2 plugin is required"
[ -f "$ENV_FILE" ] || die "$ENV_FILE not found (copy infra/.env.prod.example and fill it in)"
load_env_file "$ENV_FILE"
require_vars RR_SERVER_NAME RR_TLS_ENABLED POSTGRES_USER POSTGRES_PASSWORD POSTGRES_DB DATABASE_URL REDIS_URL \
  S3_ACCESS_KEY_ID S3_SECRET_ACCESS_KEY S3_BUCKET S3_ENDPOINT S3_PUBLIC_ENDPOINT GARAGE_RPC_SECRET GARAGE_ADMIN_TOKEN
refuse_placeholders
if [ "$RR_TLS_ENABLED" != "true" ]; then
  if [ "${ALLOW_INSECURE_TLS:-0}" = "1" ]; then warn "TLS disabled by ALLOW_INSECURE_TLS=1 (private smoke test only)"; else die "RR_TLS_ENABLED must be true in production (HTTPS is mandatory)"; fi
  # a plaintext stack is a *private* smoke test: 80/443 stay on the loopback interface only
  # (docker-compose.prod.yml binds RR_BIND; the public TLS deploy overrides it back to 0.0.0.0)
  export RR_BIND="${RR_BIND:-127.0.0.1}"
  log "TLS off → publishing 80/443 on ${RR_BIND} only (RR_BIND)"
else
  export RR_BIND="${RR_BIND:-0.0.0.0}"
fi
grep -q '^NODE_ENV=production' "$ENV_FILE" || die "NODE_ENV must be production in $ENV_FILE"

log "validating compose rendering"
mkdir -p "$ROOT_DIR/infra/runtime" "$ROOT_DIR/infra/certbot/conf" "$ROOT_DIR/infra/certbot/www"
# Garage's own public endpoint (informational for Garage; the API signs links for S3_PUBLIC_ENDPOINT itself)
sed "s#public_endpoint = .*#public_endpoint = \"${S3_PUBLIC_ENDPOINT:-$S3_ENDPOINT}\"#" "$ROOT_DIR/infra/garage/garage.prod.toml" > "$ROOT_DIR/infra/runtime/garage.toml"
compose config --quiet

# room for the build cache + the new images: a deploy that fills the disk half-way is the worst
# failure mode there is (running containers + no new image + full filesystem)
check_disk_free "$ROOT_DIR" "${DEPLOY_MIN_FREE_MB:-4096}"

if [ "$SKIP_BACKUP" = "0" ]; then
  log "pre-deploy database backup"
  "$SCRIPT_DIR/backup.sh" || die "backup failed — refusing to continue (use --skip-backup only if you know why)"
fi

if [ "$SKIP_BUILD" = "0" ]; then
  tag_rollback_images
  log "building images (api, web, migrate — a not-rebuilt migrate image silently skips new migrations)"
  GIT_SHA="${GIT_SHA:-$(git -C "$ROOT_DIR" rev-parse --short HEAD 2>/dev/null || echo unknown)}"
  export GIT_SHA # web image label + api APP_VERSION (${GIT_SHA} in docker-compose.prod.yml)
  compose build --pull api web migrate
fi

# Pre-flight the API's own environment validation with the images that are about to ship — a bad
# value (e.g. SMS_PROVIDER) must fail HERE, before the running stack is touched, not as a
# crash-looping new API behind the old web container. First deploy included: the image was just built.
log "pre-flight: API environment validation in the new image"
docker run --rm --env-file "$ENV_FILE" -e NODE_ENV=production \
  raderah-api:latest node dist/src/scripts/check-config.js \
  || die "the new API image refuses this configuration (env errors above) — nothing was changed yet"

log "starting data services and running migrations"
compose up -d postgres redis garage
compose run --rm migrate
# Reference content (new branches/topics, the four educational packages → object storage) is inserted
# once by natural key and never overwrites staff edits. Not fatal: a storage hiccup here must not
# stop the deploy — the same command can be re-run later (docs/deployment.md §5).
log "reference content seed (idempotent; reference files → object storage)"
if ! compose run --rm -e SEED_MODE=production migrate node --import tsx prisma/seed.ts; then
  warn "reference seed did not complete — new reference files/branches may be missing; re-run: compose ... run --rm -e SEED_MODE=production migrate node --import tsx prisma/seed.ts"
fi
log "starting application"
compose up -d --remove-orphans api web

scheme=https; [ "$RR_TLS_ENABLED" = "true" ] || scheme=http
host_for_curl="$RR_SERVER_NAME"; [ "$RR_TLS_ENABLED" = "true" ] || host_for_curl="127.0.0.1"
log "waiting for readiness at $scheme://$host_for_curl/api/v1/health/ready"
wait_http "$scheme://$host_for_curl/api/v1/health/ready" 200 60 3
wait_http "$scheme://$host_for_curl/healthz" 200 30 2

log "smoke checks"
"$SCRIPT_DIR/smoke.sh" "$scheme://$host_for_curl" || die "deployed but smoke checks failed — inspect with 'docker compose -f $COMPOSE_FILE --env-file $ENV_FILE logs api web' or run scripts/rollback.sh"

# inside the api container: private path to the object store, plus a presigned download through S3_PUBLIC_ENDPOINT
# (exit 3 = that public endpoint is unreachable from inside the host itself — hairpin/DNS — and needs a browser check)
log "storage smoke: put → get → presigned download → delete → bucket check"
set +e
compose exec -T api node /app/scripts/storage-smoke.mjs
smoke_rc=$?
set -e
case "$smoke_rc" in
  0) ;;
  3) warn "object storage answers on the private network, but https://${S3_PUBLIC_ENDPOINT#https://} was not reachable from inside the host. Download one file in a browser; if links fail, check the files. DNS record and the certificate (docs/deployment.md)." ;;
  *) die "object storage smoke failed (code $smoke_rc) — presigned downloads will fail; see docs/deployment.md" ;;
esac

# image hygiene: only dangling (untagged) layers are removed — the :rollback tags and older tagged
# images stay exactly as they are, so rollback.sh --to <tag> keeps working
dangling=$(docker images -f dangling=true -q | wc -l || true)
if [ "${dangling:-0}" -gt 0 ]; then
  log "pruning ${dangling} dangling image layers (rollback tags are kept)"
  docker image prune -f > /dev/null || warn "dangling image prune failed (not fatal)"
fi
compose images
log "deploy complete: $scheme://$RR_SERVER_NAME"
