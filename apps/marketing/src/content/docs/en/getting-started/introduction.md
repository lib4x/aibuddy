---
title: Introduction
description: What Zapvol is, what it can do, and how the platform is structured.
lang: en
order: 1
---

## What is Zapvol

Zapvol is a multi-platform AI agent application that enables users to complete complex, multi-step tasks through
conversational AI. Rather than simple question-and-answer chat, Zapvol agents can read and write files, execute shell
commands, search the web, create subtasks, and interact with external services — all within a sandboxed execution
environment.

The application is available on two platforms with a shared experience:

- **Web** — A full-featured browser application backed by a Hono API server and PostgreSQL
- **Desktop** — A native Electron application with local SQLite storage, running entirely offline

Both platforms share the same UI components, business logic, and agent engine. Only the storage layer and transport
mechanism differ.

---

## Key Capabilities

### AI Agent Execution

Zapvol agents follow a ReAct-style execution loop — the LLM reasons about the task, selects from 11 built-in tools
(filesystem operations, shell execution, web search, and more), observes the results, and iterates until the task is
complete. Long-running tasks are managed through automatic context compression that keeps the conversation within token
limits without losing critical information.

### Extensibility

- **Skills** — On-demand knowledge packs that follow the open [agentskills.io](https://agentskills.io) specification.
  Agents load domain-specific instructions at runtime, keeping the baseline prompt small while making deep expertise
  available when needed.
- **MCP Servers** — [Model Context Protocol](https://modelcontextprotocol.io/) integration allows connecting third-party
  tools at runtime without code changes. Supports stdio, SSE, and HTTP transports.
- **Multi-Model** — Configure and switch between LLM providers (Anthropic, OpenAI, and others) with tier-based access
  control.

### Task & Project Management

Organize work into color-coded projects. Each task maintains a full message history with the agent, supports pinning,
archiving, and provides a kanban board view for visual task management.

### Sandbox Environments

Agent tool execution is isolated in sandbox environments. Three backends are supported:

| Sandbox     | Description                      | Best for             |
| ----------- | -------------------------------- | -------------------- |
| **Node**    | Local filesystem + child_process | Development, desktop |
| **Daytona** | Cloud container via Daytona API  | Production workloads |
| **E2B**     | Cloud sandbox via E2B API        | Ephemeral execution  |

### Platform Features

- **Authentication** — Email/password + Google/GitHub OAuth via better-auth
- **Billing** — Credit-based usage tracking with Lite / Pro / Ultra tiers
- **Admin Panel** — User management, model configuration, agent creation
- **i18n** — English and Chinese (zh-CN) localization

---

## How the Docs Are Organized

| Section             | What you'll find                                                       |
| ------------------- | ---------------------------------------------------------------------- |
| **Getting Started** | Installation, environment setup, first run (you are here)              |
| **Architecture**    | System design, dependency graph, platform abstraction, agent internals |
| **Patterns**        | Coding conventions — factory functions, hook design patterns           |
| **Agent Skills**    | Skill specification, progressive disclosure model, design patterns     |

---

## Next Steps

Head over to the [Quick Start](/docs/en/getting-started/quick-start) guide to set up your development environment and
run Zapvol locally.

For a deeper understanding of the system design, see the [Architecture Overview](/docs/en/architecture/overview).
