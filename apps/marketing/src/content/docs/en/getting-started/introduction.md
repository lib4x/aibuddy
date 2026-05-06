---
title: Introduction
description: An agent that perceives, judges, and acts on its own — at lightning speed.
lang: en
order: 1
---

## What is Zapvol

**Zapvol** (pronounced `/ˈzæp.vɒl/`) has a one-sentence vision:

> **An agent that perceives, judges, and acts on its own — at lightning speed.**

It is an open-source, production-ready AI agent full-stack platform. But "full-stack" is just the vehicle — **the vision
is autonomy itself**: moving agents from tools-that-take-orders to software that senses its environment, makes its own
judgments, and acts on the user's behalf.

---

## The name: a Zap × Vol two-axis model

Zapvol is not a literal word mashup. The name encodes **two axes**:

| Axis    | Meaning              | Role                                                                                   |
| ------- | -------------------- | -------------------------------------------------------------------------------------- |
| **Zap** | Lightning velocity   | Constant — runs through every layer; "everything happens at speeds humans can't match" |
| **Vol** | Autonomy progression | Variable — three-stage: Volume → Volatile → Voluntary                                  |

Multiplied together, they form the full thesis: **Zap × Vol = autonomy, at lightning speed**.

- Drop **Zap** and Zapvol collapses to "yet another agent stack"
- Drop **Vol** and it collapses to "a fast tool"

Neither alone is the product.

---

## The three stages of Vol

These aren't rhetoric. They trace **present capability → runtime character → north-star direction**:

### Volume — handles the scale (capability foundation)

Volume × Zap: high-volume tasks, processed fast.

- **11 built-in tools** — filesystem, shell, web search, sub-agent spawning, persistent memory, browser control
- **ReAct multi-step loop** — plan → act → observe → iterate; not single-turn Q&A
- **Three-tier context compaction** — round degradation → tool truncation → LLM summarization; long tasks don't break
  the token budget
- **Cross-session long-task resumption** — survives refresh, network drop, and compaction
- **Billing and credits** — Lite / Pro / Ultra with precise token-based metering

### Volatile — adapts to the environment (runtime character)

Volatile × Zap: new environments adapted to instantly.

- **Three surfaces, one agent engine** — Web, Desktop, and Chrome extension all share `@zapvol/backend`
- **Three sandbox backends** — Node (local) / Daytona (cloud container) / E2B (cloud sandbox), switchable per context
- **Runtime MCP tool discovery** — third-party tools hot-plug without redeployment
- **Progressive skill loading** — base prompt stays small; domain expertise loads only when the task needs it
- **Dynamic tool filtering** — `prepareStep` narrows visible tools per context, preventing tool-set explosion

### Voluntary — acts on its own (north-star direction)

Voluntary × Zap: the **perceive-judge-act** loop runs streaming, in real-time.

- **Perceive** — each step the agent reads todo state, tool results, environment hints; BUA can also perceive pages
  inside the user's already-logged-in browser
- **Judge** — writes its own todo list and checks pending items every step, decides when to compact, decides which
  sub-agent to spawn
- **Act** — dispatches sub-agent teams, operates Gmail / internal portals / company SaaS on the user's behalf, actively
  reads and writes cross-session memory, self-closes via todos
- **Real-time loop** — not "deliberate for half an hour then move"; streaming decision-making, thinking while doing

---

## How this differs fundamentally from a "chatbot"

Chatbot: one question, one answer, stop.

Zapvol's agent: **perceive the environment, make a judgment, take an action** — read and write files, run shell
commands, search the web, spawn sub-agents, operate real services on the user's behalf — all inside a budget-
constrained, sandboxed environment, **and at lightning speed**.

---

## The three surfaces, at a glance

| Surface               | Role                                                   | Storage                                     |
| --------------------- | ------------------------------------------------------ | ------------------------------------------- |
| **Web**               | Full-featured browser app                              | Hono API + PostgreSQL                       |
| **Desktop**           | Electron app, no backend needed                        | Local SQLite                                |
| **BUA** (Chrome ext.) | The agent's **remote limb** — not another chat surface | `chrome.storage.local` + per-domain consent |

Web and Desktop are the same agent in two UIs — sharing React components, business logic, and the agent engine; only
storage and transport differ. **BUA is fundamentally different**: it lets the agent borrow the user's already-logged-in
Chrome to reach sites the agent will never get a session cookie for — the most concrete expression of the Voluntary
layer. Security model: see [BUA Overview](/docs/en/bua/overview).

---

## What surrounds the agent

The application layer is deliberately thin, but it covers the infrastructure a real product needs — which is what
"production-ready" actually means:

- **Projects + Tasks** — color-coded projects, task pinning, archiving, kanban view
- **Auth** — email/password + Google/GitHub OAuth via better-auth
- **Billing** — credit-based usage tracking with Lite / Pro / Ultra tiers
- **Admin Panel** — user management, model configuration, tier and tool assignment, agent creation
- **i18n** — English and Simplified Chinese (`zh-CN`)

---

## Reading paths

The docs are organized by "what you want to do", not by table of contents:

| If you want to…                                    | Start here                                                            |
| -------------------------------------------------- | --------------------------------------------------------------------- |
| Run Zapvol locally                                 | [Quick Start](/docs/en/getting-started/quick-start)                   |
| Understand the monorepo and platform abstraction   | [Architecture Overview](/docs/en/architecture/overview)               |
| Master the AI SDK internals beneath the engine     | [AI SDK Internals](/docs/en/ai-sdk/overview)                          |
| Understand **why** an agent is built the way it is | [Harness Engineering Overview](/docs/en/harness-engineering/overview) |
| Dive deep into the agent execution loop            | [Agent Engine](/docs/en/architecture/agent-engine)                    |
| Write a Skill for an agent                         | [Agent Skills Overview](/docs/en/agent-skills/overview)               |
| Understand or extend BUA                           | [BUA Overview](/docs/en/bua/overview)                                 |

> **Abstraction ladder**: Zapvol (product) → AI SDK (the framework it's built on) → Harness (the theory behind it).
> That's also the top-tab order — each click descends one abstraction layer.

---

## Next steps

Head over to the [Quick Start](/docs/en/getting-started/quick-start) guide to set up your development environment and
run Zapvol locally.
