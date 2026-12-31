# syntax=docker/dockerfile:1.12
# RadeRah API image — multi-stage: install → build (tsc + prisma generate) → slim runtime.
# Stages: `build` (dev deps + prisma CLI, used by the one-shot migrate job), `runtime` (prod deps only).
FROM node:24.24.0-bookworm-slim AS base
WORKDIR /app
ENV NPM_CONFIG_UPDATE_NOTIFIER=false \
    NPM_CONFIG_FUND=false \
    NPM_CONFIG_AUDIT=false \
    NPM_CONFIG_LOGLEVEL=error
# Workspace manifests first for layer caching
COPY package.json package-lock.json ./
COPY apps/api/package.json apps/api/package.json
COPY packages/shared/package.json packages/shared/package.json

# ---------- full dependency install (dev deps needed for tsc + prisma CLI) ----------
FROM base AS deps
RUN --mount=type=cache,target=/root/.npm npm ci

# ---------- build: generated Prisma client + shared package + API (ESM, tsc) ----------
FROM deps AS build
COPY packages/shared packages/shared
COPY apps/api/tsconfig.json apps/api/tsconfig.build.json apps/api/prisma7.config.ts apps/api/
COPY apps/api/prisma apps/api/prisma
COPY apps/api/src apps/api/src
COPY apps/api/scripts apps/api/scripts
RUN npm run build -w @raderah/shared \
 && npm run db:generate -w @raderah/api \
 && npm run build -w @raderah/api

# ---------- production dependencies only (no tsc, no prisma CLI) ----------
FROM base AS prod-deps
RUN --mount=type=cache,target=/root/.npm npm ci --omit=dev

# ---------- runtime ----------
FROM node:24.24.0-bookworm-slim AS runtime
ENV NODE_ENV=production \
    PORT=4000 \
    HOST=0.0.0.0 \
    NODE_OPTIONS=--enable-source-maps
WORKDIR /app/apps/api
COPY --from=prod-deps /app/node_modules /app/node_modules
COPY --from=prod-deps /app/packages /app/packages
# 33 compiled API modules import @raderah/shared at runtime (node_modules links it to ../../packages/shared,
# whose `exports` point at dist/): prod-deps only ever copied its manifest, so the build output is required
COPY --from=build /app/packages/shared/dist /app/packages/shared/dist
COPY --from=build /app/apps/api/dist /app/apps/api/dist
# S3 smoke test, run from inside the running container by scripts/deploy.sh (both networks: object store + public endpoint)
COPY scripts/storage-smoke.mjs /app/scripts/storage-smoke.mjs
USER node
EXPOSE 4000
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD ["node", "-e", "fetch('http://127.0.0.1:4000/api/v1/health/ready').then(r => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"]
CMD ["node", "dist/src/main.js"]

# ---------- migration/ops image: full deps (prisma CLI, tsx for seeds, admin bootstrap) ----------
FROM build AS tools
RUN rm -rf /app/node_modules/esbuild /app/node_modules/@esbuild /app/node_modules/.bin/esbuild
# S3 smoke test (put/get/signed link/delete/bucket check against the configured endpoint)
COPY scripts/storage-smoke.mjs /app/scripts/storage-smoke.mjs
WORKDIR /app/apps/api
CMD ["node", "../../node_modules/prisma/build/index.js", "migrate", "deploy"]
