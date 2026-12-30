#!/usr/bin/env bash
# CI checks of the built web image (default raderah-web:ci; WEB_IMAGE overrides it): the real nginx inside the
# image, both server-block templates.
#
#   scripts/ci/web-image-checks.sh http   plain-HTTP template (RR_TLS_ENABLED=false): SPA, /healthz, files.<name> proxied
#   scripts/ci/web-image-checks.sh tls    production TLS template (RR_TLS_ENABLED=true): both names, certificate
#                                        (trusted, never -k), HSTS, HTTP → HTTPS redirects, files.<name> proxied
#
# Port discipline — learned from CI run 52701889435. The first version published on fixed ports (-p 8443:443,
# -p 8089:80) and curl died with "SSL_ERROR_SYSCALL in connection to 127.0.0.1:8443": the TCP connection was
# accepted and closed again during the TLS handshake, although the same container had just passed `nginx -t`
# and the plain-HTTP build of the same image served fine. That is the fingerprint of ANOTHER process on the
# shared GitHub-hosted runner image listening on 127.0.0.1:8443: Docker's proxy still binds 0.0.0.0:8443
# (both sockets use SO_REUSEADDR) and on loopback the more specific listener wins — nginx never saw the request.
# Hence: every check publishes on a fresh free port bound to 127.0.0.1 only, and a failure never hides behind
# the last curl message — it prints the container state, its logs and the host listeners.
#
# Functions can be sourced without docker (assertions only): `source scripts/ci/web-image-checks.sh`.
set -euo pipefail

IMAGE="${WEB_IMAGE:-raderah-web:ci}"
APP="raderah.test"
FILES="files.raderah.test"

die() {
  # ::error → the failure also shows up as an annotation in the job summary, not only in the log
  printf '::error::web-image-checks: %s\n' "$*"
  printf 'web-image-checks: FAIL — %s\n' "$*" >&2
  exit 1
}

# A free TCP port on 127.0.0.1, chosen by the kernel right now (nothing well-known, nothing shared).
free_port() {
  python3 -c 'import socket; s = socket.socket(); s.bind(("127.0.0.1", 0)); print(s.getsockname()[1])'
}

# Who listens on a host port right now (ss hides process names of other users; the address column is enough).
listeners() { # port
  ss -ltn 2> /dev/null | awk -v p=":$1" '$4 ~ (p "$") { print }' || true
}

# Why a check failed: the container (did it stay running?), its logs, and a foreign listener on the port.
diagnose() { # container, port
  echo "::group::Container state ($1)"
  docker inspect -f 'status={{.State.Status}} running={{.State.Running}} exit={{.State.ExitCode}} error={{.State.Error}} oom={{.State.OOMKilled}} started={{.State.StartedAt}} finished={{.State.FinishedAt}}' "$1" 2>&1 ||
    echo "(container $1 no longer exists)"
  echo "::endgroup::"
  echo "::group::Container logs ($1, last 60 lines)"
  docker logs "$1" 2>&1 | tail -60 || true
  echo "::endgroup::"
  echo "::group::All containers"
  docker ps -a --format 'table {{.Names}}\t{{.Image}}\t{{.Status}}\t{{.Ports}}' || true
  echo "::endgroup::"
  echo "::group::Host listeners on port $2 (a foreign listener here answered the request, not nginx)"
  listeners "$2"
  echo "::endgroup::"
}

# wait_http url expected_status seconds [curl args…] → 0 once the status is seen, 1 after `seconds`
wait_http() {
  local url="$1" expected="$2" seconds="$3"
  shift 3
  local i code
  for (( i = 1; i <= seconds; i++ )); do
    code=$(curl -s -o /dev/null -w '%{http_code}' --max-time 3 "$@" "$url" 2> /dev/null || true)
    [ "$code" = "$expected" ] && return 0
    sleep 1
  done
  return 1
}

# ---- plain-HTTP template (RR_TLS_ENABLED=false, default RR_SERVER_NAME=localhost) ----
http_assertions() { # published port
  local port="$1" code
  curl -fsS --max-time 15 "http://127.0.0.1:${port}/healthz" | grep -qx 'ok' || die "/healthz did not answer 200 'ok'"
  curl -fsS --max-time 15 "http://127.0.0.1:${port}/" | grep -q "رَدِ راه" || die "the SPA shell is not served"
  # files.<name> is proxied to the object store: nothing listens on garage:3900 here → 502, never the SPA's 200
  code=$(curl -s --max-time 15 -o /dev/null -w '%{http_code}' -H 'Host: files.localhost' "http://127.0.0.1:${port}/raderah/probe.bin")
  [ "$code" = 502 ] || die "files.localhost must be proxied to the object store (expected 502, got $code)"
  # ACME http-01 challenges are answered from the webroot on BOTH names (the first certificate is
  # issued while the stack still runs the HTTP template): never the SPA, never a proxy — 404 here
  # (the webroot is not even mounted in this container), and the same for files.<name>
  code=$(curl -s --max-time 15 -o /dev/null -w '%{http_code}' "http://127.0.0.1:${port}/.well-known/acme-challenge/probe")
  [ "$code" = 404 ] || die "the ACME challenge location on the app name must not be served by the SPA (expected 404, got $code)"
  code=$(curl -s --max-time 15 -o /dev/null -w '%{http_code}' -H 'Host: files.localhost' "http://127.0.0.1:${port}/.well-known/acme-challenge/probe")
  [ "$code" = 404 ] || die "the ACME challenge location on files.<name> must not be proxied to the object store (expected 404, got $code)"
}

http_check() {
  local port cid
  port=$(free_port)
  cid="raderah-web-http-$$"
  echo "http: publishing the container's :80 on 127.0.0.1:${port}"
  # both templates name upstreams (api, garage): a standalone container must resolve them
  docker run -d --name "$cid" --add-host api:127.0.0.1 --add-host garage:127.0.0.1 -p "127.0.0.1:${port}:80" "$IMAGE" > /dev/null
  wait_http "http://127.0.0.1:${port}/healthz" 200 30 || {
    diagnose "$cid" "$port"
    die "the web container did not answer /healthz within 30 s"
  }
  http_assertions "$port"
  docker rm -f "$cid" > /dev/null
  echo "http: OK (SPA, /healthz, files.localhost proxied)"
}

# ---- production TLS template (RR_TLS_ENABLED=true) ----
# $1 = https port, $2 = http port, $3 = directory with fullchain.pem (trusted here) and privkey.pem
tls_assertions() {
  local https_port="$1" http_port="$2" certdir="$3"
  # the certificate file also serves as the trust anchor for the checks themselves (never -k)
  local ca=(--cacert "$certdir/live/$APP/fullchain.pem")
  local name san code location headers certificate
  # the certificate, served for both names (SNI), must cover both names
  for name in "$APP" "$FILES"; do
    certificate=$(openssl s_client -servername "$name" -connect "127.0.0.1:${https_port}" </dev/null 2>/dev/null || true)
    san=$(printf '%s\n' "$certificate" | openssl x509 -noout -ext subjectAltName 2>/dev/null | tail -n +2 | tr -d ' \n') ||
      die "could not read the certificate served for $name"
    [[ "$san" == *"DNS:${APP}"* && "$san" == *"DNS:${FILES}"* ]] || die "certificate served for $name covers: ${san:-nothing}"
  done
  # HTTPS with the certificate trusted (no -k): the SPA on the app name, HSTS on its /healthz
  curl -fsS --max-time 15 "${ca[@]}" --resolve "${APP}:${https_port}:127.0.0.1" "https://${APP}:${https_port}/" | grep "رَدِ راه" > /dev/null ||
    die "the SPA is not served over HTTPS on ${APP}"
  curl -fsSI --max-time 15 "${ca[@]}" --resolve "${APP}:${https_port}:127.0.0.1" "https://${APP}:${https_port}/healthz" |
    grep -qi '^strict-transport-security:' || die "HSTS header missing on ${APP}"
  # files.<name>: proxied to the object store (nothing listens on garage:3900 → 502, never the SPA's 200); HSTS also on error responses
  headers=$(mktemp)
  code=$(curl -s --max-time 15 "${ca[@]}" -D "$headers" -o /dev/null -w '%{http_code}' --resolve "${FILES}:${https_port}:127.0.0.1" \
    "https://${FILES}:${https_port}/raderah/probe.bin")
  [ "$code" = 502 ] || die "${FILES} must be proxied to the object store (expected 502, got $code)"
  grep -qi '^strict-transport-security:' "$headers" || die "HSTS header missing on ${FILES}"
  rm -f "$headers"
  # plain HTTP → HTTPS for both names, path and query preserved.
  # Never `read < <(curl …)` here: curl's -w output has no trailing newline, `read` then returns 1
  # at EOF and set -e ends the script silently right at this line (run 52708315221 et al. — the
  # step "failed" in 1–2 s with every real assertion already passed and no error message).
  for name in "$APP" "$FILES"; do
    out=$(curl -s --max-time 15 -o /dev/null -w '%{http_code} %{redirect_url}' -H "Host: $name" "http://127.0.0.1:${http_port}/some/path?q=1")
    code=${out%% *}
    location=${out#* }
    [ "$code" = 301 ] && [ "$location" = "https://${name}/some/path?q=1" ] ||
      die "${name}: expected 301 → https://${name}/some/path?q=1, got ${code} ${location}"
  done
  # an unknown Host header on :80 must NOT be redirected (host-header injection / open redirect):
  # the default_server block drops it with 404 instead of echoing $host into a Location header
  code=$(curl -s --max-time 15 -o /dev/null -w '%{http_code}' -H "Host: evil.example" "http://127.0.0.1:${http_port}/some/path")
  [ "$code" = 404 ] || die "an unknown Host on :80 must be dropped (expected 404, got $code) — not redirected to https://evil.example"
}

tls_check() {
  local work certdir live https_port http_port cid out
  work=$(mktemp -d)
  certdir="$work/certs"
  live="$certdir/live/$APP" # certbot's layout under the mounted ./certbot/conf: live/<domain>/
  mkdir -p "$certdir" "$live"
  # a self-signed certificate for both names; trusted by the checks themselves below (never -k).
  # openssl's own errors are kept (a runner without a working openssl must fail loudly, not in chmod)
  if ! openssl req -x509 -newkey rsa:2048 -nodes -days 2 -subj "/CN=${APP}" \
      -addext "subjectAltName=DNS:${APP},DNS:${FILES}" \
      -addext "basicConstraints=critical,CA:TRUE" \
      -keyout "$live/privkey.pem" -out "$live/fullchain.pem" 2> "$work/openssl.err"; then
    cat "$work/openssl.err" >&2
    die "openssl could not generate the test certificate (stderr above)"
  fi
  [ -s "$live/privkey.pem" ] && [ -s "$live/fullchain.pem" ] ||
    die "openssl reported success but a certificate file is missing (ls: $(ls -la "$live" 2>&1))"
  chmod 644 "$live"/*.pem
  chmod 755 "$work" "$certdir" "$live" # mktemp -d gives 700; the container must be able to traverse into it
  # the certificate is laid out exactly like certbot writes it under the mounted ./certbot/conf,
  # which the compose file mounts at /etc/nginx/certs: nginx therefore reads live/<domain>/…,
  # precisely the paths the TLS template loads (a flat cert here would prove nothing about prod)
  # nginx -t renders the RR_* template and checks every server block (its verdict is on stderr)
  out=$(docker run --rm --add-host api:127.0.0.1 --add-host garage:127.0.0.1 -v "$certdir:/etc/nginx/certs:ro" \
    -e RR_SERVER_NAME="$APP" -e RR_TLS_ENABLED=true "$IMAGE" nginx -t 2>&1 || true)
  printf '%s\n' "$out"
  printf '%s\n' "$out" | grep -q "test is successful" || {
    die "nginx -t rejected the rendered TLS configuration (output above)"
  }
  https_port=$(free_port)
  http_port=$(free_port)
  # the kernel may hand out the same ephemeral port twice in a row — publishing both would collide
  while [ "$http_port" = "$https_port" ]; do http_port=$(free_port); done
  cid="raderah-web-tls-$$"
  echo "tls: publishing :443 on 127.0.0.1:${https_port} and :80 on 127.0.0.1:${http_port}"
  docker run -d --name "$cid" --add-host api:127.0.0.1 --add-host garage:127.0.0.1 \
    -v "$certdir:/etc/nginx/certs:ro" -p "127.0.0.1:${https_port}:443" -p "127.0.0.1:${http_port}:80" \
    -e RR_SERVER_NAME="$APP" -e RR_TLS_ENABLED=true "$IMAGE" > /dev/null
  wait_http "https://${APP}:${https_port}/healthz" 200 30 --cacert "$live/fullchain.pem" --resolve "${APP}:${https_port}:127.0.0.1" || {
    diagnose "$cid" "$https_port"
    die "the TLS server did not answer /healthz with a trusted certificate within 30 s"
  }
  tls_assertions "$https_port" "$http_port" "$certdir"
  docker rm -f "$cid" > /dev/null
  rm -rf "$work"
  echo "tls: OK (both names, certificate, HSTS, redirects, ${FILES} proxied)"
}

main() {
  command -v docker > /dev/null || die "docker is required"
  # documented for the next reader of a log: fixed ports the first version of this check used to publish on
  echo "::group::Listeners on the fixed ports the first version of this check used (8088, 8089, 8443)"
  listeners 8088
  listeners 8089
  listeners 8443
  echo "::endgroup::"
  case "${1:-}" in
    http) http_check ;;
    tls) tls_check ;;
    *) die "usage: $0 http | tls" ;;
  esac
}

if [[ "${BASH_SOURCE[0]}" == "$0" ]]; then
  main "$@"
fi
