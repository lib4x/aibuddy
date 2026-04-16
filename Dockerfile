# Zapvol Server — Multi-stage Dockerfile
#
# Single image — runs API server + BullMQ worker together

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
CMD ["sh", "-c", "node apps/server/dist/db-migrate.mjs && node apps/server/dist/worker.mjs & node apps/server/dist/index.mjs"]
