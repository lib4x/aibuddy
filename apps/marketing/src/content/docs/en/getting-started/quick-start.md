---
title: Quick Start
description: Pick a stack — Web or Desktop — and have the agent responding to a message in about ten minutes.
lang: en
order: 2
---

## What You'll Have at the End

A local Zapvol install — either as a **web app** at `localhost:8000` (with a Hono API server and PostgreSQL) or as a
**desktop app** (Electron with local SQLite) — with the agent responding to your first message. The optional BUA section
at the end works with either stack.

---

## Prerequisites

| Requirement | Version  | Notes                                    |
| ----------- | -------- | ---------------------------------------- |
| Node.js     | >= 20    | LTS recommended                          |
| pnpm        | >= 10.32 | `corepack enable` to install             |
| PostgreSQL  | >= 15    | **Web stack only** (Desktop uses SQLite) |

Optional:

- **Redis** — Web stack only; needed for resumable SSE recovery (long agent runs that survive page reloads)
- **Daytona / E2B API key** — either stack; needed only to run tools in a cloud sandbox instead of locally
- **Chrome / Chromium** — needed only to develop the BUA extension

---

## Get the Code

```bash
git clone https://github.com/zapvol/zapvol.git
cd zapvol
pnpm install
```

`pnpm install` is shared by both stacks — it bootstraps the entire monorepo.

---

## Choose Your Stack

You don't need both — pick the one that matches your goal:

| Goal                                                | Stack       |
| --------------------------------------------------- | ----------- |
| Contributing to the web frontend or API server      | **Web**     |
| Deploying Zapvol as a multi-user service            | **Web**     |
| Running Zapvol as a personal agent on your machine  | **Desktop** |
| Working on Electron / SQLite / single-user features | **Desktop** |

The two stacks share the same agent engine, UI components, and tool set. They differ in storage, auth, transport, and
configuration surface.

---

## Web Stack

A two-process setup: Vite dev server for the frontend + tsx watcher for the API server. State lives in PostgreSQL;
authentication goes through better-auth.

### Configure the server `.env`

```bash
cp apps/server/.env.example apps/server/.env
```

Minimum required block:

```env
# Database
DATABASE_URL=postgresql://postgres:postgres@localhost:5432/zapvol

# Auth — generate a random string with at least 32 characters
BETTER_AUTH_SECRET=your-secret-key-at-least-32-chars
BASE_URL=http://localhost:8001

# AI — Gateway is the recommended path; all model calls flow through it
AI_GATEWAY_API_KEY=your-ai-gateway-key

# Sandbox — defaults to a local Node sandbox
SANDBOX_TYPE=node
```

**On the AI key**: Zapvol uses an AI Gateway by default to unify provider routing. If you don't have a gateway key, you
can fall back to direct provider keys (`ANTHROPIC_API_KEY=...` or `OPENAI_API_KEY=...`). `NODE_SANDBOX_WORKSPACE` has a
sensible default; only set it if you want to pin the sandbox root explicitly.

<details>
<summary>Optional environment variables</summary>

```env
# OAuth providers — enables social login
GOOGLE_CLIENT_ID=
GOOGLE_CLIENT_SECRET=
GITHUB_CLIENT_ID=
GITHUB_CLIENT_SECRET=

# MCP OAuth providers — enables MCP servers that require OAuth
LINEAR_CLIENT_ID=
LINEAR_CLIENT_SECRET=

# Web search tools
TAVILY_API_KEY=
EXA_API_KEY=

# Cloud sandboxes — pick one if you don't want the local Node sandbox
DAYTONA_API_URL=https://app.daytona.io/api
DAYTONA_API_KEY=
E2B_API_KEY=

# Object storage — enables context offloading and file uploads
R2_ACCOUNT_ID=
R2_ACCESS_KEY_ID=
R2_SECRET_ACCESS_KEY=
R2_BUCKET_NAME=
R2_PUBLIC_URL=

# Skills — directory the agent loads skills from
SKILLS_DIR=./skills
```

</details>

### Set up the database

```bash
createdb zapvol
pnpm --filter=@zapvol/server run db:reset
pnpm --filter=@zapvol/server run db:seed
```

For a first install, `db:reset` + `db:seed` is the standard "fresh start" — `db:reset` rebuilds the schema, `db:seed`
populates default models, agents, tier configs, and a demo account. **Re-running `db:reset` later will drop your data**,
so use it deliberately after that.

### Run it

```bash
pnpm dev:app
```

This starts both processes — Web frontend on `localhost:8000`, API server on `localhost:8001`.

### Verify

1. Open http://localhost:8000
2. Register, or log in with the seeded demo account
3. Create a task and send a message to the agent
4. The agent should stream a reply and — if a tool is needed — start using tools

### Troubleshooting

| Symptom                             | Likely cause                                                                 |
| ----------------------------------- | ---------------------------------------------------------------------------- |
| 401 from the model on first message | `AI_GATEWAY_API_KEY` empty or invalid; or fall back to a direct provider key |
| Server crashes on boot              | `DATABASE_URL` wrong, or PostgreSQL not running                              |
| Login fails / redirect loop         | `BASE_URL` doesn't match where the server is actually serving                |
| Web page loads but API calls 404    | Server not running, or running on a port other than `8001`                   |
| Agent replies but never uses tools  | `SANDBOX_TYPE` unset, or sandbox initialization failed (check server logs)   |
| Port 8000 / 8001 already in use     | Stop the conflicting process or change ports in the respective `dev` scripts |

---

## Desktop Stack

A single Electron process with local SQLite storage. **No PostgreSQL, no better-auth, no OAuth** — the desktop app uses
a single hard-coded `local-user` and stores data in your OS's per-user app data directory. Authentication-related env
vars are not used at all.

### Configure the desktop `.env`

```bash
cp apps/desktop/.env.example apps/desktop/.env
```

The file is short:

```env
ELECTRON_RENDERER_URL=http://localhost:8002

# AI Gateway key — required if you want the agent to work out-of-the-box
AI_GATEWAY_API_KEY=your-ai-gateway-key
```

**Two paths for the AI key**:

1. **Gateway** (above) — fill in `AI_GATEWAY_API_KEY` and the agent works on first launch
2. **BYOK (Bring Your Own Key)** — leave the env empty and add per-provider keys after first launch, in the app's
   **Settings → API Keys** page (Anthropic / OpenAI / etc., stored encrypted via Electron `safeStorage`)

If both are set, BYOK takes precedence for the model's provider.

### Run it

```bash
pnpm dev:desktop
```

This launches Electron in dev mode with the renderer served from `localhost:8002`. The SQLite database is created
automatically on first launch, in the OS's per-user app-data directory:

| OS      | Path                                   |
| ------- | -------------------------------------- |
| Windows | `%APPDATA%\zapvol\`                    |
| macOS   | `~/Library/Application Support/zapvol` |
| Linux   | `~/.config/zapvol`                     |

### Verify

1. The Electron window opens automatically
2. (BYOK only) Open **Settings → API Keys** and add a provider key
3. Create a task and send a message to the agent
4. The agent should stream a reply and start using tools

### Troubleshooting

| Symptom                           | Likely cause                                                                                                |
| --------------------------------- | ----------------------------------------------------------------------------------------------------------- |
| Window opens, agent fails on send | Neither `AI_GATEWAY_API_KEY` nor a BYOK key is set; add one in Settings                                     |
| Tools fail or don't appear        | Sandbox dependencies missing; check the main-process console (View → Toggle Developer Tools → Main Process) |
| White window / nothing renders    | `ELECTRON_RENDERER_URL` doesn't match the dev port `8002`                                                   |
| App launches but data is empty    | First-launch state — create a task to bootstrap the SQLite schema                                           |
| Want to reset local data          | Quit the app, delete the per-user app-data directory, relaunch                                              |

---

## (Optional) Set Up the BUA Browser Extension

The Browser Use Agent (BUA) is a Chrome extension that lets the agent act inside your already-logged-in browser, under
per-domain consent. Compatible with either stack.

### Dev mode (recommended)

```bash
pnpm dev:ext
```

WXT launches a fresh Chromium dev profile with the extension pre-loaded and HMR active. **No manual
`chrome://extensions` load step needed** — that flow is for the production build only.

### Production build (install into your normal Chrome)

```bash
pnpm build:ext
```

Then in Chrome:

1. Open `chrome://extensions`
2. Enable **Developer mode**
3. Click **Load unpacked** and select `apps/browser-extension/.output/chrome-mv3/`

### Pairing

Pairing differs by stack:

- **Web stack** — the extension communicates with the web app via Chrome's `externally_connectable` channel; trigger
  pairing from the web app's BUA settings page
- **Desktop stack** — Electron runs a loopback WebSocket server (`127.0.0.1:48123`) and stores a per-machine pairing
  token; copy the token from **Desktop Settings → Browser Extension** into the extension's Options page

Full guide: [BUA Development](/docs/en/browser-extension/development).

---

## Common Scripts

```bash
pnpm lint              # ESLint across all packages
pnpm format            # Format with Prettier
pnpm format:check      # Check formatting without writing
```

Production builds: `pnpm build`, or scoped: `pnpm build:web`, `pnpm build:server`, `pnpm build:desktop`,
`pnpm build:ext`.

If you want every dev process at once (Web + Server + Desktop + Marketing + Browser Extension), use `pnpm dev`. For
day-to-day work, prefer the stack-specific commands above — `pnpm dev` is heavier than most workflows need.

---

## Where to Next

- [Architecture Overview](/docs/en/architecture/overview) — monorepo topology, dependency boundaries, how the platform
  abstraction works
- [Harness Engineering](/docs/en/harness-engineering/overview) — _why_ agents are built this way; the conceptual model
- [Agent Engine](/docs/en/architecture/agent-engine) — internals of the AI execution loop, tool registry, context
  compaction
- [Agent Skills](/docs/en/agent-skills/overview) — the progressive skill loading system
- [BUA Overview](/docs/en/browser-extension/overview) — what BUA is, why it's a separate surface, and the security model
