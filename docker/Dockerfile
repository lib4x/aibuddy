# Aibuddy Server — Multi-stage Dockerfile
#
# ONE container runs BOTH server + worker under supervisord (cost-conscious
# deploy). The entrypoint applies DB migrations once, then execs supervisord
# which owns both processes. Manage them via `supervisorctl` inside the
# container. See docker/supervisord.conf + docker/entrypoint.sh.
#
# Build context is the repo root, NOT this directory:
#   docker build -f docker/Dockerfile -t aibuddy-server .
# Railway / Compose are configured to pass the repo root as context.

# ── Stage 1: Base ──
# Keep the node major in sync with root package.json "engines.node" (+ .nvmrc) —
# .npmrc sets engine-strict=true, so a mismatch fails `pnpm install` outright.
# Keep this pnpm version in sync with root package.json "packageManager" — else
# corepack ignores the prepared version and re-downloads the one pinned there.
#
# Debian-based (-slim), NOT -alpine: with SANDBOX_TYPE=node the agent executes
# scripts inside this container, and the shell tool lets it install packages. PyPI
# wheels target manylinux (glibc) — musllinux coverage thins out across the long
# tail, and a miss silently degrades to a source build that needs a toolchain we
# don't ship. glibc keeps `pip install <anything>` on the wheel path.
FROM node:24-slim AS base
RUN corepack enable && corepack prepare pnpm@11.14.0 --activate
WORKDIR /app

# ── Stage 2: Install dependencies ──
# Copy the package.json of EVERY workspace package @aibuddy/server depends on
# (its full transitive @aibuddy/* graph), so `--filter=@aibuddy/server...` can
# resolve the workspace. Missing any one fails `pnpm install` with an unresolved
# @aibuddy/* dependency. Keep this list in sync with apps/server dependencies.
FROM base AS deps
COPY pnpm-lock.yaml pnpm-workspace.yaml package.json ./
COPY packages/common/package.json packages/common/
COPY packages/logger/package.json packages/logger/
COPY packages/errors/package.json packages/errors/
COPY packages/ai/package.json packages/ai/
COPY packages/sandbox/package.json packages/sandbox/
COPY packages/tool/package.json packages/tool/
COPY packages/compaction/package.json packages/compaction/
COPY packages/memory/package.json packages/memory/
COPY packages/skill/package.json packages/skill/
COPY packages/knowledge/package.json packages/knowledge/
COPY packages/workbench/package.json packages/workbench/
COPY packages/core/package.json packages/core/
COPY packages/http/package.json packages/http/
COPY apps/server/package.json apps/server/
RUN pnpm install --frozen-lockfile --filter=@aibuddy/server...

# ── Stage 3: Build ──
# Copy the source of the same graph, then build server + all its deps in one
# topological pass (`...`). Everything ends up inlined in the server bundle
# (tsup noExternal), so the intermediate dists exist only for esbuild to resolve
# each workspace package's entry point while bundling — nothing ships them.
FROM deps AS build
COPY packages/common/ packages/common/
COPY packages/logger/ packages/logger/
COPY packages/errors/ packages/errors/
COPY packages/ai/ packages/ai/
COPY packages/sandbox/ packages/sandbox/
COPY packages/tool/ packages/tool/
COPY packages/compaction/ packages/compaction/
COPY packages/memory/ packages/memory/
COPY packages/skill/ packages/skill/
COPY packages/knowledge/ packages/knowledge/
COPY packages/workbench/ packages/workbench/
COPY packages/core/ packages/core/
COPY packages/http/ packages/http/
COPY apps/server/ apps/server/
COPY tsconfig.json ./
RUN pnpm --filter=@aibuddy/server... build

# ── Stage 4: Production image ──
# Same node major AND same distro as `base` above — see the notes there.
FROM node:24-slim AS production
WORKDIR /app
# supervisor manages server + worker as two processes in this one container. It is
# a Python program, so this also puts python3 on PATH — which SANDBOX_TYPE=node
# relies on to run agent scripts. Installing pip is a separate decision: Debian
# marks system python EXTERNALLY-MANAGED (PEP 668), so `pip install` needs a venv
# or an explicit override. Until that lands, agent scripts get stdlib only.
RUN apt-get update \
    && apt-get install -y --no-install-recommends supervisor \
    && rm -rf /var/lib/apt/lists/*
# No node_modules, and no packages/*/dist: tsup inlines every dependency and
# workspace package into these .mjs files, so this plus a node binary IS the
# runtime. There is no prod-install stage for the same reason.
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
