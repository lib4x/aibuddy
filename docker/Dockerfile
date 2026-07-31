# Zapvol Server — Multi-stage Dockerfile
#
# ONE container runs BOTH server + worker under supervisord (cost-conscious
# deploy). The entrypoint applies DB migrations once, then execs supervisord
# which owns both processes. Manage them via `supervisorctl` inside the
# container. See docker/supervisord.conf + docker/entrypoint.sh.
#
# Build context is the repo root, NOT this directory:
#   docker build -f docker/Dockerfile -t zapvol-server .
# Railway / Compose are configured to pass the repo root as context.

# ── Stage 1: Base ──
# Keep the node major in sync with root package.json "engines.node" (+ .nvmrc) —
# .npmrc sets engine-strict=true, so a mismatch fails `pnpm install` outright.
# Keep this pnpm version in sync with root package.json "packageManager" — else
# corepack ignores the prepared version and re-downloads the one pinned there.
FROM node:24-alpine AS base
RUN corepack enable && corepack prepare pnpm@11.14.0 --activate
WORKDIR /app

# ── Stage 2: Install dependencies ──
FROM base AS deps
COPY pnpm-lock.yaml pnpm-workspace.yaml package.json ./
COPY packages/common/package.json packages/common/
COPY packages/backend/package.json packages/backend/
COPY packages/http/package.json packages/http/
COPY apps/server/package.json apps/server/
RUN pnpm install --frozen-lockfile --filter=@zapvol/server...

# ── Stage 3: Build ──
FROM deps AS build
COPY packages/common/ packages/common/
COPY packages/backend/ packages/backend/
COPY packages/http/ packages/http/
COPY apps/server/ apps/server/
COPY tsconfig.json ./
# @zapvol/* is bundled into the server output (tsup noExternal), so esbuild reads
# the packages' SOURCE — http needs no separate build step, only to be present.
RUN pnpm --filter=@zapvol/common build && \
    pnpm --filter=@zapvol/backend build && \
    pnpm --filter=@zapvol/server build

# ── Stage 4: Production dependencies only ──
FROM base AS prod-deps
COPY pnpm-lock.yaml pnpm-workspace.yaml package.json ./
COPY packages/common/package.json packages/common/
COPY packages/backend/package.json packages/backend/
COPY packages/http/package.json packages/http/
COPY apps/server/package.json apps/server/
RUN pnpm install --frozen-lockfile --filter=@zapvol/server... --prod

# ── Stage 5: Production image ──
# Same node major as `base` above — see the engine-strict note there.
FROM node:24-alpine AS production
WORKDIR /app
# supervisor manages server + worker as two processes in this one container.
RUN apk add --no-cache supervisor
COPY --from=prod-deps /app/ ./
COPY --from=build /app/packages/common/dist/ packages/common/dist/
COPY --from=build /app/packages/backend/dist/ packages/backend/dist/
COPY --from=build /app/apps/server/dist/ apps/server/dist/
COPY --from=build /app/apps/server/drizzle/ apps/server/drizzle/
COPY docker/supervisord.conf /etc/supervisord.conf
COPY docker/entrypoint.sh /usr/local/bin/entrypoint.sh
COPY docker/exit-on-fatal.sh /usr/local/bin/exit-on-fatal.sh
RUN chmod +x /usr/local/bin/entrypoint.sh /usr/local/bin/exit-on-fatal.sh
EXPOSE 8001
# Entrypoint: migrate once, then supervisord runs server + worker for the
# container's life. Override the command only for one-off tasks (e.g. a shell).
CMD ["/usr/local/bin/entrypoint.sh"]
