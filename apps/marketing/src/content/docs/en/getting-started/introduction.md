---
title: Introduction
description: What Zapvol is, what makes it different from a chatbot, and how to find your way around the docs.
lang: en
order: 1
---

## What is Zapvol

Zapvol is an AI agent application for completing complex, multi-step tasks. Where a chatbot answers a question and
stops, a Zapvol agent **plans, acts, observes, and iterates** — reading and writing files, running shell commands,
searching the web, spawning sub-agents, and operating real services on the user's behalf — all inside a sandboxed
execution environment with a configurable budget.

The application is built around one shared agent engine that runs across three surfaces:

- **Web** — full-featured browser app, backed by a Hono API server and PostgreSQL
- **Desktop** — Electron app with local SQLite storage; no backend infrastructure required
- **Browser Extension (BUA)** — Chrome MV3 extension that lets the agent act inside the user's _already-logged-in_
  browser, under per-domain, time-scoped consent

Web and Desktop are the same agent in two UIs — they share React components, business logic, and the agent engine; only
storage and transport differ. **BUA is fundamentally different**: it is not another chat surface, but a _remote limb_
the agent uses to reach sites it could never reach otherwise (Gmail, internal portals, banks). See
[BUA Overview](/docs/en/browser-extension/overview) for the security model.

---

## What the Agent Can Do

### A reasoning loop with tools

Every agent runs a ReAct-style loop: the LLM reasons, picks a tool, observes the result, and decides what to do next.
The tool set is broad and modular — file access, shell execution, web search, sub-agent spawning, persistent memory,
browser control, multi-agent team coordination. Tools are grouped into capability tiers (`core` / `system` /
`advanced`), and each user's plan controls which tiers are available.

### Sandboxed execution

Tool calls that touch the filesystem or run code execute inside a sandbox. Three backends are supported:

| Sandbox     | Description                      | Best for             |
| ----------- | -------------------------------- | -------------------- |
| **Node**    | Local filesystem + child_process | Development, desktop |
| **Daytona** | Cloud container via Daytona API  | Production workloads |
| **E2B**     | Cloud sandbox via E2B API        | Ephemeral execution  |

### Skills and MCP — extending the agent without code changes

- **Skills** — on-demand knowledge packs following the open [agentskills.io](https://agentskills.io) spec. The base
  prompt stays small; deep expertise loads only when the task needs it. See
  [Agent Skills Overview](/docs/en/agent-skills/overview).
- **MCP servers** — agents can connect to third-party tools at runtime via
  [Model Context Protocol](https://modelcontextprotocol.io/) (stdio, SSE, HTTP).

### Persistent memory and multi-agent teams

- **Memory** — agents save and recall facts across tasks (`save_memory` / `recall_memory`).
- **Teams** — a coordinator agent can spawn a team of specialist sub-agents, distribute sub-tasks, and merge results
  back. Useful for tasks too large for a single context window.

### Long-running, resumable runs

The agent loop streams over SSE on web and IPC on desktop. Long runs survive page reloads, network drops, and
conversation compaction — the conversation is rebuilt from the persisted store and resumed. Token-budget pressure
triggers automatic context compaction without losing critical state.

---

## What's Around the Agent

The application layer is purposefully thin, but it covers the basics a real product needs:

- **Projects + Tasks** — color-coded projects, task pinning, archiving, kanban view
- **Auth** — email/password + Google/GitHub OAuth via better-auth
- **Billing** — credit-based usage tracking with Lite / Pro / Ultra tiers
- **Admin Panel** — user management, model configuration, tier and tool assignment, agent creation
- **i18n** — English and Simplified Chinese (`zh-CN`)

---

## Reading Paths

The docs are organized so you can read by goal, not by table of contents.

| If you want to…                                  | Start here                                                            |
| ------------------------------------------------ | --------------------------------------------------------------------- |
| Run Zapvol locally                               | [Quick Start](/docs/en/getting-started/quick-start)                   |
| Understand the monorepo and platform abstraction | [Architecture Overview](/docs/en/architecture/overview)               |
| Understand _why_ an agent is built the way it is | [Harness Engineering Overview](/docs/en/harness-engineering/overview) |
| Dive deep into the agent execution loop          | [Agent Engine](/docs/en/architecture/agent-engine)                    |
| Write a Skill for an agent                       | [Agent Skills Overview](/docs/en/agent-skills/overview)               |
| Understand or extend the BUA browser extension   | [BUA Overview](/docs/en/browser-extension/overview)                   |

> **Architecture vs Harness Engineering** — the **Architecture** section answers _"how is this codebase structured?"_;
> the **Harness Engineering** section answers _"why are agents built this way at all?"_. Most contributors will
> eventually read both.

---

## Next Steps

Head over to the [Quick Start](/docs/en/getting-started/quick-start) guide to set up your development environment and
run Zapvol locally.
