# ◐ aibuddy

[English](README.md) · [简体中文](README.zh-CN.md)

> A self-hostable multi-agent workspace for tasks, team conversations, schedules, and structured knowledge work.

|                    |                                                                       |
| ------------------ | --------------------------------------------------------------------- |
| Runtime apps       | 3 — Web (`:8000`) · API/worker (`:8001`) · Desktop (`:8002`)          |
| Workspace packages | 15 — runtime, UI, tools, memory, knowledge, skills, sandbox, and more |
| Sandbox backends   | 3 — Node · Daytona · E2B                                              |
| Storage            | PostgreSQL (server) · encrypted SQLite (desktop)                      |
| Languages          | English · 简体中文                                                    |
| Runtime            | Node.js 24 · pnpm 11.14                                               |

## 30 seconds: one task's journey

![A task enters through Web or Desktop, runs through the shared Agent runtime, and produces actions, durable context, and deliverables](images/readme-task-journey.svg)

Web and Desktop share the React application and agent runtime. Their platform adapters differ: the hosted path uses
Hono, PostgreSQL, Redis, and a worker; Desktop runs the same product locally with Electron and encrypted SQLite.

## Why aibuddy

Most agent prototypes stop at a prompt and a tool loop. Aibuddy connects that loop to the rest of a usable workspace:
long-running tasks, team conversations, reusable experts, schedules, knowledge, skills, MCP servers, deliverables,
administration, and two application surfaces.

The monorepo keeps these concerns separate without duplicating them. Agent capabilities live in small runtime packages;
Web and Desktop reuse the same UI and contracts; storage, transport, and deployment remain platform adapters.

## What aibuddy does not do

- **It does not ship model weights.** Configure an AI Gateway key or supported provider credentials.
- **It is not guaranteed unattended automation.** Agents can pause for questions, confirmation, or other user gates.
- **It is not a browser-automation extension.** This repository currently contains Web, Server, and Desktop apps only.
- **Every screen is not equally mature.** Core task and platform flows coexist with product areas still being developed.
- **It does not contain the marketing site or long-form product docs.** Those live in the adjacent
  [`aibuddy-web`](../aibuddy-web) repository.

## Product surfaces

| Surface              | Purpose                                                                   |
| -------------------- | ------------------------------------------------------------------------- |
| Tasks & deliverables | Run agent tasks, inspect streamed tool activity, and collect outputs      |
| Teams & experts      | Work with people and configured agent members in shared conversations     |
| Schedules            | Define recurring agent work and inspect its runs                          |
| Agent toolkit        | Configure models, API keys, skills, knowledge, and MCP servers            |
| Workbench & Career   | Structured company, talent, opportunity, job, and résumé workflows        |
| Administration       | Manage users, access, models, tiers, tasks, usage, evaluation, and health |

## Architecture

![Aibuddy monorepo composition: Web and Desktop share the application and runtime packages while keeping platform adapters separate](images/readme-architecture.svg)

The 15 workspace packages are intentionally narrower than the three deployable apps:

- **Foundation:** `common`, `errors`, `logger`.
- **Agent capabilities:** `ai`, `tool`, `sandbox`, `skill`, `knowledge`, `memory`, `compaction`, `workbench`.
- **Composition:** `core`, `http`, `app`, `web-admin`.

## Local development

Prerequisites: Node.js 24.x, pnpm 11.14.x, PostgreSQL, and Redis for the hosted server/worker path.

```bash
pnpm install
```

For local server development, create `apps/server/.env`:

```env
DATABASE_URL=postgresql://postgres:postgres@localhost:5432/aibuddy
REDIS_URL=redis://localhost:6379/0
BETTER_AUTH_SECRET=replace-with-at-least-32-random-characters
BASE_URL=http://localhost:8001

AI_GATEWAY_API_KEY=          # or ANTHROPIC_API_KEY / OPENAI_API_KEY
TAVILY_API_KEY=              # optional web search
SANDBOX_TYPE=node            # node | daytona | e2b
```

Then initialize the database and start the required surface:

```bash
pnpm --filter=@aibuddy/server db:setup

pnpm dev:app        # Web + API + worker
pnpm dev:web        # Web only, :8000
pnpm dev:server     # API + worker, :8001
pnpm dev:desktop    # Electron renderer, :8002
```

Useful repository checks:

```bash
pnpm typecheck
pnpm lint
pnpm build
pnpm format:check
```

## Deployment

The repository contains Docker Compose definitions for PostgreSQL, Redis, and a server container that runs the Hono API
and BullMQ worker under supervisord. Copy `.env.example` to `.env`, provide the required secret and model credentials,
then use the Compose configuration appropriate to your environment:

```bash
docker compose -f docker/docker-compose.yaml up -d
```

The Web frontend has a separate Cloudflare Pages build via `pnpm --filter=web deploy:cf`. Review the operations docs
before treating the included deployment files as a production configuration.

## Further reading

Long-form documentation is published at [aibuddy.day/docs](https://www.aibuddy.day/docs/en/):

- [Agent runtime](https://www.aibuddy.day/docs/en/agent/agent-engine/)
- [Memory](https://www.aibuddy.day/docs/en/memory/memory-system/)
- [Multi-agent systems](https://www.aibuddy.day/docs/en/multi-agent/multi-agent/)
- [Operations](https://www.aibuddy.day/docs/en/operations/overview/)
- [Platform and identity](https://www.aibuddy.day/docs/en/platform/auth/)

Surface-specific notes live in the README files under `apps/` where available.

## License

The open-source license will be finalized before public release.
