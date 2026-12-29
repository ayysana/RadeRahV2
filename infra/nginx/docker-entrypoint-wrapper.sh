#!/bin/sh
# Chooses the server-block template set before the official nginx image entrypoint renders it.
set -eu
if [ "${RR_TLS_ENABLED:-false}" = "true" ]; then
  export NGINX_ENVSUBST_TEMPLATE_DIR=/etc/nginx/templates-tls
else
  export NGINX_ENVSUBST_TEMPLATE_DIR=/etc/nginx/templates-http
fi
export NGINX_ENVSUBST_FILTER="^RR_"
export NGINX_ENVSUBST_OUTPUT_DIR=/etc/nginx/conf.d
exec /docker-entrypoint.sh "$@"
