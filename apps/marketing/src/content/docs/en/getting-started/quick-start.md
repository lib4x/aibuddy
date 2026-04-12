---
title: Quick Start
description: Set up your development environment and run Zapvol locally in minutes.
lang: en
order: 2
---

## Prerequisites

| Requirement | Version  | Notes                        |
| ----------- | -------- | ---------------------------- |
| Node.js     | >= 20    | LTS recommended              |
| pnpm        | >= 10.32 | `corepack enable` to install |
| PostgreSQL  | >= 15    | Required for the web server  |

Optional (for specific features):

- **Redis** — Required for resumable SSE stream recovery on the web server
- **Daytona / E2B API keys** — Required only if using cloud sandboxes

---

## Installation

```bash
git clone https://github.com/zapvol/zapvol.git
cd zapvol
pnpm install
```

---

## Environment Configuration

Create a `.env` file in `apps/server/`:

```bash
cp apps/server/.env.example apps/server/.env
```

The minimum required variables:

```env
# Database
DATABASE_URL=postgresql://postgres:postgres@localhost:5432/zapvol

# Auth (generate a random string, minimum 32 characters)
BETTER_AUTH_SECRET=your-secret-key-at-least-32-chars
BASE_URL=http://localhost:8001

# AI — at least one provider key is required
AI_GATEWAY_API_KEY=your-ai-gateway-key
# Or use individual provider keys:
# ANTHROPIC_API_KEY=sk-ant-...
# OPENAI_API_KEY=sk-...

# Sandbox (default: local Node.js sandbox)
SANDBOX_TYPE=node
NODE_SANDBOX_WORKSPACE=./workspace
```

<details>
<summary>Full environment variable reference</summary>

```env
# OAuth providers (optional — enables social login)
GOOGLE_CLIENT_ID=
GOOGLE_CLIENT_SECRET=
GITHUB_CLIENT_ID=
GITHUB_CLIENT_SECRET=

# Web search (optional — enables tavily_search tool)
TAVILY_API_KEY=

# Cloud sandboxes (optional — pick one)
DAYTONA_API_URL=https://app.daytona.io/api
DAYTONA_API_KEY=
E2B_API_KEY=

# File storage (optional — enables context offloading)
R2_ACCOUNT_ID=
R2_ACCESS_KEY_ID=
R2_SECRET_ACCESS_KEY=
R2_BUCKET_NAME=
R2_PUBLIC_URL=

# Skills directory (optional)
SKILLS_DIR=./skills
```

</details>

---

## Database Setup

Create the database and run migrations:

```bash
# Create the PostgreSQL database
createdb zapvol

# Run migrations and seed initial data
pnpm --filter=@zapvol/server run db:reset
pnpm --filter=@zapvol/server run db:seed
```

`db:reset` drops and recreates all tables. `db:seed` populates the database with default models, agents, and a demo user
account.

---

## Start Development

### All apps at once

```bash
pnpm dev
```

This starts all four apps via Turborepo:

| App       | URL                   | Description             |
| --------- | --------------------- | ----------------------- |
| Web       | http://localhost:8000 | React SPA frontend      |
| Server    | http://localhost:8001 | Hono API server         |
| Desktop   | http://localhost:8002 | Electron app (dev mode) |
| Marketing | http://localhost:8004 | Docs & marketing site   |

### Individual apps

```bash
pnpm dev:app          # Web + Server only (most common)
pnpm dev:web          # Web frontend only
pnpm dev:server       # API server only
pnpm dev:desktop      # Electron desktop only
pnpm dev:marketing    # Marketing site only
```

### Build for production

```bash
pnpm build            # Build all
pnpm build:web        # Web only
pnpm build:server     # Server only
pnpm build:desktop    # Desktop only
```

---

## Verify It Works

1. Open http://localhost:8000 in your browser
2. Register or log in with the seeded demo account
3. Create a new task and send a message to the agent
4. The agent should respond and (if configured) be able to use tools

If the agent cannot use tools, check that `SANDBOX_TYPE` and `NODE_SANDBOX_WORKSPACE` are configured in your `.env`.

---

## Code Quality

```bash
pnpm lint             # Run ESLint across all packages
pnpm format           # Format with Prettier
pnpm format:check     # Check formatting without modifying files
```

---

## Next Steps

- [Architecture Overview](/docs/en/architecture/overview) — Understand the monorepo structure, dependency graph, and
  platform abstraction
- [Agent System](/docs/en/architecture/agent-system) — How the AI execution loop, tool registry, and context compaction
  work
- [Agent Skills](/docs/en/agent-skills/overview) — Learn about the progressive skill loading system
