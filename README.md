# ◐ aibuddy

[English](README.md) · [简体中文](README.zh-CN.md)

> Open-source, self-hostable AI agent workspace with Web, Desktop, and browser-use extension included.

aibuddy is a complete AI agent product you can run, deploy, and customize. It includes the agent runtime, shared React
UI, Hono API server, Electron desktop app, Chrome MV3 browser-use extension, sandbox execution, auth, billing tiers,
admin console, i18n, and Docker deployment.

It is built for teams who want a production-ready starting point instead of stitching together an LLM SDK, tool runner,
browser automation layer, auth system, UI shell, and deployment pipeline from scratch.

|                  |                                                                                     |
| ---------------- | ----------------------------------------------------------------------------------- |
| Surfaces         | 3 — Web (`:8000`) · Desktop (Electron, `:8002`) · Chrome extension (BUA)             |
| Shared packages  | 4 — `common` · `core` · `http` · `app`                                              |
| Sandbox backends | 3 — Node · Daytona · E2B                                                            |
| Agent tools      | 20+ — filesystem · shell · web/people/company search · browser · kanban · memory … |
| Tiers            | Lite / Pro / Ultra                                                                  |
| Storage          | PostgreSQL (server) · SQLite (desktop)                                              |
| Languages        | English · 简体中文                                                                  |

## What you get

| Layer               | Included out of the box                                                            |
| ------------------- | ---------------------------------------------------------------------------------- |
| User apps           | Web app, Electron desktop app, Chrome MV3 browser-use extension                    |
| Agent runtime       | Multi-step planning loop, tool calling, reflection, human gates, task completion   |
| Tools               | Filesystem, sandboxed shell, web search, people/company search, browser, kanban    |
| Extensibility       | Skills, MCP servers, model/provider configuration, tool registry                   |
| Production basics   | Auth, admin console, billing tiers, i18n, worker process, Docker image             |
| Platform adapters   | HTTP for server, IPC for desktop, PostgreSQL for server, SQLite for desktop        |
| Execution isolation | Node, Daytona, and E2B sandbox backends                                            |

## Quickstart

**Prerequisites:** Node.js 24.x · pnpm 11.14.x · PostgreSQL (for the server).

```bash
pnpm install
```

Create `apps/server/.env` for local server development. Docker Compose reads a root `.env` copied from `.env.example`;
that template uses Compose-friendly database variables, while local server development usually uses `DATABASE_URL`.

```env
DATABASE_URL=postgresql://postgres:postgres@localhost:5432/aibuddy
BETTER_AUTH_SECRET=your-secret-min-32-chars
BASE_URL=http://localhost:8001

AI_GATEWAY_API_KEY=          # unified gateway key — or per-provider: ANTHROPIC_API_KEY / OPENAI_API_KEY
TAVILY_API_KEY=              # web search (optional)

SANDBOX_TYPE=node            # node | daytona | e2b
# DAYTONA_API_URL=           # required only when SANDBOX_TYPE=daytona
# DAYTONA_API_KEY=
# E2B_API_KEY=               # required only when SANDBOX_TYPE=e2b
```

```bash
pnpm dev:app        # web + server
pnpm dev:web        # web only, :8000
pnpm dev:server     # server only, :8001
pnpm dev:desktop    # desktop, :8002
pnpm dev:ext        # Chrome extension (WXT dev + HMR)
```

Use `pnpm --filter=@aibuddy/server run db:reset` to recreate the local database and
`pnpm --filter=@aibuddy/server run db:seed` to load sample data.

## 30 seconds: one task's journey

![aibuddy task journey](docs/images/aibuddy-task-journey-en.svg)

The whole loop lives in `@aibuddy/core`; the UI and transport layers are thin. A single step may fan out to a
**sandbox** (agent-written shell/code, isolated from the host) or to the **BUA extension** (real clicks/keystrokes in
the employee's already-authenticated browser via Chrome DevTools Protocol).

## Why aibuddy

- **Complete product, not a pile of parts.** The runtime, UI, transport, storage adapters, auth, admin, browser-use
  extension, worker, and deployment path are all present in one repo.
- **One codebase, three surfaces.** The agent engine, component library, hooks, and API contracts are shared packages.
  Platform differences are quarantined to storage and transport. A feature is written once and ships to web, desktop,
  and, where relevant, the extension.
- **Reaches sites the server can't.** Gmail, internal portals, company SaaS trust the employee's logged-in browser, not
  a headless bot. BUA borrows that session and acts inside it via CDP — no re-authentication, no scraping around a login
  wall.
- **Agent code runs sandboxed.** Shell commands and generated code execute in an isolated Node / Daytona / E2B sandbox,
  never on the host process.

## What aibuddy does NOT do

- **Not an unattended autonomous bot** — the agent stops and asks via `ask_user_question` / `confirm` gates when a
  decision is genuinely the user's.
- **BUA does not capture credentials** — it reuses an existing browser session. No passwords, no 2FA, ever stored. The
  Chrome "…is debugging this browser" bar is deliberately left visible.
- **Not a headless scraper / Playwright replacement** — BUA drives one real, logged-in browser UX-first, not a fleet of
  headless instances.
- **Ships no model weights** — bring your own keys (a unified AI gateway key, or per-provider keys).
- **Marketing site and long-form product docs are not in this repo** — they live in the separate, co-located
  [`aibuddy-web`](../aibuddy-web) repo and deploy independently. This repo's `docs/` folder is for engineering notes,
  ADRs, and deployment support material.

## Architecture

### Monorepo & dependency rules

```
@aibuddy/common ───────────── pure types + Zod schemas · depended on by EVERYTHING
      │
      ├─ @aibuddy/core ──── services · repositories · agent engine · sandbox   (server + desktop)
      │        │
      │        └─ @aibuddy/http ── Hono app · h() · auth + error middleware        (server + desktop)
      │
      ├─ @aibuddy/app ──────── UI · hooks · contracts · i18n                       (web + desktop)
      │
      └─ apps/bua ──────────── Chrome MV3 extension · may import common ONLY

apps:  web (React · :8000)   server (Hono · :8001)   desktop (Electron · :8002)   bua (WXT extension)
```

- `@aibuddy/core` and `@aibuddy/http` are **server + desktop only** — web/app must never import them.
- `@aibuddy/app` is **web + desktop only** — the server must never import it.
- `apps/bua` runs in the MV3 sandbox (no Node APIs) and may depend on `@aibuddy/common` **only**.

### Platform abstraction

The same business logic runs on both platforms — only storage and transport change:

| Concern      | Web (Server)          | Desktop (Electron)      |
| ------------ | --------------------- | ----------------------- |
| Database     | PostgreSQL + Drizzle  | SQLite + better-sqlite3 |
| Transport    | HTTP (Hono routes)    | IPC (Electron handlers) |
| Auth         | better-auth + JWT     | Local stub              |
| File storage | Cloudflare R2         | Local filesystem        |
| Encryption   | Production encryption | Electron SafeStorage    |

### Agent engine

Long-running tasks stay within the token budget through automatic context compaction: completed rounds are summarized,
oversized tool outputs (file reads, grep results) are truncated, and compression data is offloaded to external storage
(R2) for later retrieval. See the `agent/` docs under Further reading.

## Agent tools

The model calls one tool per step. Capabilities, grouped:

| Group             | Tools                                                                        |
| ----------------- | ---------------------------------------------------------------------------- |
| Files & shell     | `filesystem` (ls/read/write/edit/glob/grep) · `shell` (sandboxed execution)  |
| Web & research    | `tavily_search` · `exa_people_search` · `exa_company_search`                 |
| Browser (BUA)     | `browser` — drives the user's logged-in Chrome via CDP (runs as a subagent)  |
| Orchestration     | `task` (subtasks) · `plan` · `reflect` · `write_todos` · `gate` / `confirm`  |
| Work surfaces     | `kanban` · `memory` · `team`                                                 |
| Knowledge         | `view_skill` · `knowledge`                                                    |
| Human-in-the-loop | `ask_user_question`                                                          |
| Lifecycle         | `complete`                                                                    |

Skills (on-demand [agentskills.io](https://agentskills.io) knowledge packs) and MCP servers (stdio / SSE / HTTP) extend
this set at runtime.

## Extension points

aibuddy is designed to be used as-is or adapted into a team-specific agent product. Common customization points include:

- Models and providers through the AI gateway or per-provider API keys.
- Agent tools through the backend tool registry.
- Knowledge and workflows through Skills and MCP servers.
- Sandbox execution through Node, Daytona, or E2B adapters.
- Storage through repository interfaces with PostgreSQL and SQLite implementations.
- UI, pages, hooks, and service contracts through `@aibuddy/app`.
- Browser automation policy through the BUA extension and browser bridge protocol.

## Deployment

A single multi-stage `Dockerfile` produces one image that runs the Hono API **and** the BullMQ worker under supervisord;
the entrypoint applies Drizzle migrations on every start before either process boots.

```bash
# Run on a VPS (pulls the pre-built image from ghcr.io)
cp .env.example .env    # set BETTER_AUTH_SECRET + at least one AI key
docker compose -f docker/docker-compose.yaml up -d      # → http://localhost:8001

# Release: pushing a v* tag triggers the GitHub Actions build → ghcr.io → optional SSH deploy
git tag v1.0.0 && git push origin v1.0.0
```

The web frontend deploys to Cloudflare Pages (`pnpm --filter=web deploy:cf`). Full CI/CD, first-time VPS setup, and the
required GitHub secrets are documented in the ops docs (see Further reading).

## Further reading

Product and architecture docs live in the co-located [`aibuddy-web`](../aibuddy-web) repo, under
`src/content/docs/{en,zh-cn}/`:

- **Agent** — engine, tools, compaction, subagents, prompts → `agent/`
- **BUA** — Browser Use Agent lifecycle, protocol, security model → `bua/`
- **Auth** — better-auth, sessions, JWT → `platform/auth.md`
- **Operations** — deployment, self-host on AWS EC2, runtime health → `operations/`

Per-surface details live in `apps/*/README.md` and `packages/*/README.md` where those files exist.

## License

License to be finalized before public release.
