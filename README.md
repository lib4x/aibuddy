# Zapvol

Multi-platform AI agent application (Web + Desktop) that enables users to complete complex tasks through conversational
AI with tool execution, sandboxed code running, and extensible skills.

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

## Architecture Overview

### Agent Execution Flow

```
User Message → Task Orchestrator → Context Assembly → AI SDK Stream
                                        ↓
                              ┌─────────────────────┐
                              │  4-Layer Prompt      │
                              │  1. System Policy    │
                              │  2. Memory/Context   │
                              │  3. Tool Instructions │
                              │  4. Environment      │
                              └─────────────────────┘
                                        ↓
                              Tool Calls → Sandbox Execution
                                        ↓
                              Context Compaction (if needed)
                                        ↓
                              SSE Stream → Client UI
```

### Built-in Agent Tools

| Tool                 | Description                                         |
| -------------------- | --------------------------------------------------- |
| `filesystem`         | ls, read, write, edit, glob, grep                   |
| `execute`            | Shell command execution with timeout & streaming    |
| `ask_user_question`  | Human-in-the-loop clarification                     |
| `tavily_search`      | General web search                                  |
| `exa_people_search`  | Professional profile search (1B+ profiles)          |
| `exa_company_search` | Company data search (50M+ pages)                    |
| `load_skill`         | On-demand skill loading from library                |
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
