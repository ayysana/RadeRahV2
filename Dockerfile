# syntax=docker/dockerfile:1.12
# RadeRah web image — the approved Vite/React build served by nginx (static SPA + reverse proxy for /api).
FROM node:24.24.0-bookworm-slim AS build
WORKDIR /app
ENV NPM_CONFIG_UPDATE_NOTIFIER=false NPM_CONFIG_FUND=false NPM_CONFIG_AUDIT=false NPM_CONFIG_LOGLEVEL=error
COPY package.json package-lock.json ./
COPY apps/api/package.json apps/api/package.json
COPY packages/shared/package.json packages/shared/package.json
RUN --mount=type=cache,target=/root/.npm npm ci
COPY tsconfig.json vite.config.ts index.html ./
COPY packages/shared packages/shared
COPY src src
COPY public public
# the shared package is imported by the web app (types + schemas) → build it first
RUN npm run build -w @raderah/shared && npm run build

FROM nginx:1.30.9-alpine AS runtime
ARG GIT_SHA=unknown
LABEL org.opencontainers.image.title="raderah-web" org.opencontainers.image.revision="${GIT_SHA}"
COPY infra/nginx/nginx.conf /etc/nginx/nginx.conf
COPY infra/nginx/snippets /etc/nginx/snippets
COPY infra/nginx/templates-tls /etc/nginx/templates-tls
COPY infra/nginx/templates-http /etc/nginx/templates-http
COPY infra/nginx/docker-entrypoint-wrapper.sh /docker-entrypoint-wrapper.sh
COPY --from=build /app/dist /usr/share/nginx/html
RUN chmod +x /docker-entrypoint-wrapper.sh && rm -f /etc/nginx/conf.d/default.conf
ENV RR_SERVER_NAME=localhost \
    RR_TLS_ENABLED=false
EXPOSE 80 443
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD ["wget", "-q", "-O", "/dev/null", "http://127.0.0.1/healthz"]
ENTRYPOINT ["/docker-entrypoint-wrapper.sh"]
CMD ["nginx", "-g", "daemon off;"]
