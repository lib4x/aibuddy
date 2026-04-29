# Zapvol Server — Multi-stage Dockerfile
#
# Single image, two roles: server (default CMD) and worker (override).
# Build context is the repo root, NOT this directory:
#   docker build -f docker/Dockerfile -t zapvol-server .
# Railway / Compose are configured to pass the repo root as context.

# ── Stage 1: Base ──
FROM node:22-alpine AS base
RUN corepack enable && corepack prepare pnpm@10.32.1 --activate
WORKDIR /app

# ── Stage 2: Install dependencies ──
FROM base AS deps
COPY pnpm-lock.yaml pnpm-workspace.yaml package.json ./
COPY packages/common/package.json packages/common/
COPY packages/backend/package.json packages/backend/
COPY apps/server/package.json apps/server/
RUN pnpm install --frozen-lockfile --filter=@zapvol/server...

# ── Stage 3: Build ──
FROM deps AS build
COPY packages/common/ packages/common/
COPY packages/backend/ packages/backend/
COPY apps/server/ apps/server/
COPY skills/ skills/
COPY tsconfig.json ./
RUN pnpm --filter=@zapvol/common build && \
    pnpm --filter=@zapvol/backend build && \
    pnpm --filter=@zapvol/server build

# ── Stage 4: Production dependencies only ──
FROM base AS prod-deps
COPY pnpm-lock.yaml pnpm-workspace.yaml package.json ./
COPY packages/common/package.json packages/common/
COPY packages/backend/package.json packages/backend/
COPY apps/server/package.json apps/server/
RUN pnpm install --frozen-lockfile --filter=@zapvol/server... --prod

# ── Stage 5: Production image ──
FROM node:22-alpine AS production
WORKDIR /app
COPY --from=prod-deps /app/ ./
COPY --from=build /app/packages/common/dist/ packages/common/dist/
COPY --from=build /app/packages/backend/dist/ packages/backend/dist/
COPY --from=build /app/apps/server/dist/ apps/server/dist/
COPY --from=build /app/apps/server/drizzle/ apps/server/drizzle/
COPY --from=build /app/skills/ skills/
EXPOSE 8001
# Default: API server. Worker service overrides via Railway startCommand.
# Migrations run as a release/pre-deploy hook on the server service, NOT in CMD.
CMD ["node", "apps/server/dist/index.mjs"]
