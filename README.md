# Zapvol

> **Zapvol** (`/ˈzæp.vɒl/`) — **an agent that perceives, judges, and acts on its own — at lightning speed.**

Open-source, production-ready AI agent full-stack platform. One codebase ships to Web, Desktop, and a Chrome
extension that drives the user's already-logged-in browser.

## The name: Zap × Vol — velocity × autonomy

The name encodes two axes. Both are load-bearing — drop either and the thesis collapses.

- **Zap** — lightning velocity, constant across every layer. Everything below happens at speeds humans can't match.
- **Vol** — three-stage autonomy progression, from present capability to north-star direction:
  - **Volume** — handle large-scale, long-context, multi-step tasks (the capability foundation)
  - **Volatile** — adapt across surfaces, sandboxes, and runtime-discovered tools (the runtime character)
  - **Voluntary** — perceive, judge, and act on the user's behalf (the north-star)

|                  |                                                      |
| ---------------- | ---------------------------------------------------- |
| Surfaces         | 3 — Web / Desktop / Chrome Extension (BUA)           |
| Sandbox backends | 3 — Node / Daytona / E2B                             |
| Built-in tools   | 11                                                   |
| Tiers            | Lite / Pro / Ultra                                   |
| Languages        | English + 简体中文                                    |

## Features

- **AI Agent Execution** — Multi-step task completion with 11 built-in tools (filesystem, shell, web search, subtask
  creation, etc.)
- **Sandbox Environments** — Local (Node.js), Daytona, or E2B cloud sandboxes for secure code execution
- **Skills System** — On-demand domain-specific knowledge packs following [agentskills.io](https://agentskills.io) spec
- **MCP Integration** — Extend agent capabilities via Model Context Protocol servers (stdio, SSE, HTTP)
- **Multi-Platform** — Shared UI across web (React + Hono) and desktop (Electron) with platform-specific storage
- **Projects & Tasks** — Organize work into projects with kanban boards, pinning, and archiving
- **Chat Interface** — Direct agent chats, group conversations, and message threading
- **Multi-Model Support** — Configure and switch between LLM providers with tier-based access control
- **Billing & Credits** — Monthly credit grants, consumption tracking, and tier management (Lite / Pro / Ultra)
- **Admin Panel** — User management, model configuration, agent creation, and tier settings
- **i18n** — English and Chinese (zh-CN) localization via i18next
- **Auth** — Email/password + Google/GitHub OAuth via better-auth with JWT

## Tech Stack

| Layer      | Technology                                          |
| ---------- | --------------------------------------------------- |
| Monorepo   | pnpm 10 + Turborepo                                 |
| Frontend   | React 19, Vite 8, Tailwind CSS 4, React Router 7    |
| State      | TanStack React Query 5 (server), Zustand 5 (client) |
| Backend    | Hono 4, Node.js, Drizzle ORM                        |
| Database   | PostgreSQL (server), SQLite (desktop)               |
| Desktop    | Electron 41, electron-vite                          |
| AI         | Vercel AI SDK 6, MCP                                |
| Auth       | better-auth with JWT plugin                         |
| Validation | Zod 4                                               |
| i18n       | i18next + react-i18next                             |

## Project Structure

```
zapvol/
├── packages/
│   ├── common/    (@zapvol/common)   — Pure types + Zod schemas (shared by all)
│   ├── backend/   (@zapvol/backend)  — Services, repositories, agent engine, infra interfaces
│   └── app/       (@zapvol/app)      — React components, hooks, pages, i18n, contracts
├── apps/
│   ├── web/       — Web frontend (Vite + React, port 8000)
│   ├── server/    (@zapvol/server)   — API server (Hono + Node, port 8001)
│   ├── desktop/   (@zapvol/desktop)  — Electron app (port 8002)
│   └── marketing/ — Marketing & docs site (Astro, port 8004)
└── scripts/       — DB reset, seed, utilities
```

### Dependency Rules

```
@zapvol/common  ← everything depends on this
@zapvol/backend ← server + desktop only (NEVER web/app)
@zapvol/app     ← web + desktop only (NEVER server)
```

## Getting Started

### Prerequisites

- **Node.js** >= 20
- **pnpm** >= 10.32
- **PostgreSQL** (for server)

### Install

```bash
pnpm install
```

### Environment Variables

Create `apps/server/.env`:

```env
# Database
DATABASE_URL=postgresql://postgres:postgres@localhost:5432/zapvol

# Auth
BETTER_AUTH_SECRET=your-secret-min-32-chars
BASE_URL=http://localhost:8001

# OAuth (optional)
GOOGLE_CLIENT_ID=
GOOGLE_CLIENT_SECRET=
GITHUB_CLIENT_ID=
GITHUB_CLIENT_SECRET=

# AI
AI_GATEWAY_API_KEY=         # unified AI gateway key
# or individual provider keys:
ANTHROPIC_API_KEY=
OPENAI_API_KEY=

# Web Search (optional)
TAVILY_API_KEY=

# Sandbox
SANDBOX_TYPE=node            # node | daytona | e2b
NODE_SANDBOX_WORKSPACE=./workspace

# Storage (optional, for context offloading)
R2_ACCOUNT_ID=
R2_ACCESS_KEY_ID=
R2_SECRET_ACCESS_KEY=
R2_BUCKET_NAME=
R2_PUBLIC_URL=
```

### Development

```bash
# All apps
pnpm dev

# Web + Server only
pnpm dev:app

# Individual apps
pnpm dev:web        # port 8000
pnpm dev:server     # port 8001
pnpm dev:desktop    # port 8002
pnpm dev:marketing  # port 8004
```

### Build

```bash
pnpm build
```

### Database

```bash
# Reset database (drop + recreate + migrate)
pnpm --filter=@zapvol/server run db:reset

# Seed with sample data
pnpm --filter=@zapvol/server run db:seed
```

### Lint & Format

```bash
pnpm lint
pnpm format
```

## Deployment

### Architecture

![Deployment Architecture](docs/images/deployment-architecture.svg)

### Dockerfile — Multi-stage Build

The `Dockerfile` produces two targets from a single build:

```
Stage 1: base          Node 22 Alpine + pnpm
Stage 2: deps          Install all dependencies (dev + prod)
Stage 3: build         Copy source → tsup build (common → backend → server)
Stage 4: prod-deps     Install production dependencies only
Stage 5a: server       prod-deps + compiled JS + drizzle migrations + skills
Stage 5b: worker       prod-deps + compiled JS (no migrations/skills needed)
```

Output: two minimal images containing only compiled `.mjs` files + production `node_modules`.

### CI/CD Pipeline (`.github/workflows/docker.yml`)

**Trigger**: push a git tag matching `v*` (e.g., `v1.0.0`)

**Job 1 — Build & Push (CI):**

1. **Checkout** — pull the tagged commit
2. **Setup BuildX** — enables Docker layer caching
3. **Login** — authenticate to ghcr.io using the built-in `GITHUB_TOKEN` (no secrets to configure)
4. **Extract version** — strips `v` prefix from tag (`v1.0.0` → `1.0.0`)
5. **Build & push** — builds `Dockerfile` target `production`, pushes as `zapvol-server:1.0.0` + `latest`

**Job 2 — Deploy (CD):**

6. **SSH into VPS** — connects using `appleboy/ssh-action`
7. **Pull new image** — `docker compose pull` fetches the just-built image
8. **Restart containers** — `docker compose up -d` replaces old containers
9. **Cleanup** — `docker image prune -f` removes old images to save disk

Deploy job only runs when `DEPLOY_ENABLED` variable is set to `true` (disabled by default).

**Required GitHub configuration:**

| Type     | Name             | Value                                          |
| -------- | ---------------- | ---------------------------------------------- |
| Secret   | `VPS_HOST`       | VPS IP or domain                               |
| Secret   | `VPS_USER`       | SSH username (e.g., `deploy`)                  |
| Secret   | `VPS_SSH_KEY`    | Private SSH key (ed25519 recommended)          |
| Variable | `DEPLOY_ENABLED` | `true` to enable auto-deploy                   |
| Variable | `DEPLOY_PATH`    | Docker compose directory (default: `~/zapvol`) |

Set these in GitHub repo → Settings → Secrets and variables → Actions.

**Caching**: uses GitHub Actions cache (`type=gha`), so unchanged layers are reused across builds.

**Cost**: free for public repos, 2000 min/month for private repos.

### VPS First-time Setup

```bash
# 1. Install Docker (Ubuntu/Debian)
curl -fsSL https://get.docker.com | sh

# 2. Create deploy directory
mkdir ~/zapvol && cd ~/zapvol

# 3. Download docker-compose.yaml and .env.example
mkdir docker
curl -o docker/docker-compose.yaml \
  https://raw.githubusercontent.com/zapvol/zapvol/main/docker/docker-compose.yaml
curl -O https://raw.githubusercontent.com/zapvol/zapvol/main/.env.example

# 4. Configure
cp .env.example .env
# Edit .env — set BETTER_AUTH_SECRET, AI keys, etc.
```

### Docker Quick Start (VPS)

```bash
# 1. Configure environment
cp .env.example .env
# Edit .env — set BETTER_AUTH_SECRET and at least one AI key

# 2. Start all services (pulls pre-built images from ghcr.io).
#    The one-shot `migrate` service runs Drizzle migrations before server / worker start.
docker compose -f docker/docker-compose.yaml up -d

# 3. Server is now running at http://localhost:8001
```

**Local build** (without pre-built images):

```bash
docker compose -f docker/docker-compose.yaml -f docker/docker-compose.build.yaml up -d --build
```

**Services:**

| Service    | Description                                               | Port |
| ---------- | --------------------------------------------------------- | ---- |
| `migrate`  | One-shot — runs Drizzle migrations and exits              | —    |
| `server`   | Hono API + WebSocket                                      | 8001 |
| `worker`   | BullMQ queue consumer (separate process)                  | —    |
| `postgres` | PostgreSQL 16                                             | —    |
| `redis`    | Redis 8                                                   | —    |

**Useful commands** (run from repo root, prefix every command with `-f docker/docker-compose.yaml`):

```bash
docker compose -f docker/docker-compose.yaml logs -f server worker   # tail logs
docker compose -f docker/docker-compose.yaml down                    # stop all
docker compose -f docker/docker-compose.yaml down -v                 # stop + delete data
```

### Release & Update

```bash
# Release — triggers CI build + auto deploy (if DEPLOY_ENABLED=true)
git tag v1.0.0 && git push origin v1.0.0

# Manual deploy (if auto-deploy is disabled)
ssh user@vps "cd ~/zapvol && VERSION=1.0.0 docker compose pull && VERSION=1.0.0 docker compose up -d"

# Run migrations after update (if schema changed)
ssh user@vps "cd ~/zapvol && docker compose exec server node apps/server/dist/db-migrate.mjs"
```

### Web Frontend (Cloudflare Pages)

```bash
pnpm --filter=web deploy:cf
```

Or connect the GitHub repo in [Cloudflare Dashboard](https://dash.cloudflare.com) for automatic deploys on push.

## Architecture Overview

### Agent Execution Flow

![Agent Execution Flow](docs/images/agent-execution-flow.svg)

### Built-in Agent Tools

| Tool                 | Description                                         |
| -------------------- | --------------------------------------------------- |
| `filesystem`         | ls, read, write, edit, glob, grep                   |
| `execute`            | Shell command execution with timeout & streaming    |
| `ask_user_question`  | Human-in-the-loop clarification                     |
| `tavily_search`      | General web search                                  |
| `exa_people_search`  | Professional profile search (1B+ profiles)          |
| `exa_company_search` | Company data search (50M+ pages)                    |
| `view_skill`         | On-demand skill loading from library                |
| `task`               | Create and manage subtasks                          |
| `reflect`            | Agent self-reflection and planning                  |
| `write_todos`        | Generate structured output (kanban, markdown, JSON) |
| `complete`           | Signal task completion                              |

### Context Compaction

Long-running agent tasks are managed through automatic context compression:

- **Round compaction** — Summarizes completed agent rounds to preserve token budget
- **Step truncation** — Compresses large tool outputs (file reads, grep results)
- **Offloading** — Stores compression data externally (R2) for later retrieval

### Platform Abstraction

The same business logic runs on both platforms — only the storage and transport layer differs:

| Concern      | Web (Server)          | Desktop (Electron)      |
| ------------ | --------------------- | ----------------------- |
| Database     | PostgreSQL + Drizzle  | SQLite + better-sqlite3 |
| Transport    | HTTP (Hono routes)    | IPC (Electron handlers) |
| Auth         | better-auth + JWT     | Local stub              |
| File Storage | Cloudflare R2         | Local filesystem        |
| Encryption   | Production encryption | Electron SafeStorage    |

## License

Private. All rights reserved.
