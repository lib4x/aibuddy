---
title: Agent Team
description: Multi-agent collaboration with shared task lists, inter-member messaging, and a real-time Team Card UI
lang: en
order: 15
---

## What Problem Does Agent Team Solve?

The existing `task` tool spawns **one-shot subagents**: they receive a prompt, work in isolation, deliver artifacts, and
die. No coordination, no communication, no shared state. This works for independent subtasks but falls apart when the
work requires **multiple agents to collaborate** — sharing discoveries, sequencing dependent tasks, or adjusting
strategy based on what others find.

Agent Team introduces a **persistent, coordinated multi-agent session**: a Lead agent spawns specialized members that
work in parallel, communicate through messages, and progress through a shared task list with dependency resolution.

### When to Use Each

| Scenario                               | Approach               |
| -------------------------------------- | ---------------------- |
| Quick one-shot generation              | `task` tool (subagent) |
| Independent research or analysis       | `task` tool (subagent) |
| Code review across multiple modules    | Agent Team             |
| Complex project with sequential phases | Agent Team             |

---

## Architecture Overview

![Agent Team Architecture](/docs/images/agent-team-architecture.svg)

Agent Team runs **within the existing `TaskOrchestrator` flow** — it does not have its own orchestrator. During the
setup phase, `setupTeamForLead()` registers the team services in the process-wide `team-registry` (idempotent) and marks
`ctx.team = {}` on the Lead context; the team tools then operate inside the standard agent loop alongside `filesystem`,
`execute`, etc. and look up the services via `getTeamServices()` at the call site. If `"team"` is not in the agent's
tool list, setup is skipped — zero overhead.

### Three Services

**TeamCoordinator** — the brain. Manages team lifecycle, resolves task dependencies, and routes messages between
members. Backed by `TeamRepository` (PG for server, in-memory for tests). When a task completes, the coordinator
automatically unblocks downstream tasks whose dependencies are now satisfied.

**TeamExecutionService** — the muscle. Launches and manages concurrent member agent streams. Each member gets its own
`ZapvolContext` with a scoped sandbox, the `TEAM_MEMBER_PROMPT`, and a `prepareStep` hook that injects incoming messages
before each LLM call. Tracks `AbortController` per member for graceful shutdown on dissolution.

**team.tool.ts** — the interface. Seven AI SDK tool wrappers that bridge LLM calls to the coordinator and execution
service. The tool set depends on who's calling: Lead agents get 5 tools (`spawn_team`, `create_team_task`,
`team_status`, `dissolve_team`, `send_team_message`); members get 3 tools (`claim_task`, `complete_team_task`,
`send_team_message`).

---

## End-to-End Flow: A Concrete Scenario

![Agent Team Lifecycle](/docs/images/agent-team-lifecycle.svg)

> **User message**: "Review the security, performance, and test coverage of our auth module."

The **main agent** — the same one that handles every user message — receives this request. If the tier has `"team"`
enabled, the agent's tool set includes team tools alongside `read_file`, `execute`, etc. The agent reads the request,
judges it needs three specialists working in parallel, and **decides on its own** to call `spawn_team`. From this moment
on, this main agent acts as the **Lead** of the team — it's not a new entity, just a new role for the same agent.

### ① Spawn — Lead Creates the Team

The Lead calls `spawn_team` with three member definitions:

```
spawn_team({
  name: "Auth Module Review",
  members: [
    { name: "SecurityReviewer", agentType: "code-reviewer", initialPrompt: "Review auth module for vulnerabilities..." },
    { name: "PerfAnalyzer",     agentType: "code-reviewer", initialPrompt: "Profile auth endpoints for bottlenecks..." },
    { name: "TestReviewer",     agentType: "code-reviewer", initialPrompt: "Audit test coverage for auth module..." }
  ]
})
```

Behind the scenes: the coordinator creates a team record in the database, registers each member, and the execution
service launches three **concurrent agent streams** — each with its own isolated sandbox (`.team/{teamId}/{name}/`), its
own `TEAM_MEMBER_PROMPT`, and only 3 tools (`claim_task`, `complete_team_task`, `send_team_message`). Members cannot
interact with the user, spawn subagents, or create teams — they are scoped workers.

At this point, the **Team Card** appears in the user's chat showing team status.

### ② Assign — Lead Creates Tasks with Dependencies

The Lead then creates tasks for the shared task list:

```
create_team_task({ title: "Map auth endpoints", description: "..." })                                → Task A (claimable)
create_team_task({ title: "Static security scan", description: "...", dependencies: [A] })            → Task B (blocked by A)
create_team_task({ title: "Profile hot paths", description: "...", dependencies: [A] })               → Task C (blocked by A)
create_team_task({ title: "Check test coverage", description: "..." })                                → Task D (claimable)
create_team_task({ title: "Write summary report", description: "...", dependencies: [B, C, D] })      → Task E (blocked by B,C,D)
```

Tasks A and D are immediately **claimable** (no dependencies). Tasks B, C, E are **blocked** until their dependencies
complete. The coordinator resolves this automatically — when A completes, B and C become claimable; when B, C, D all
complete, E becomes claimable.

### ③ Work — Members Claim and Execute Autonomously

Members don't wait for instructions — they work on their own. Before each LLM step, the `prepareStep` hook checks the
coordinator for:

- **New messages** from Lead or other members → injected as `<system-reminder>`
- **Newly claimable tasks** → listed so the member can pick one

A typical member flow:

1. SecurityReviewer sees Task A is claimable → calls `claim_task(A)` → reads auth code → calls `complete_team_task(A)`
2. Task A completes → coordinator automatically unblocks Tasks B and C
3. SecurityReviewer sees Task B is now claimable → claims it → runs security scan → completes it
4. Meanwhile, PerfAnalyzer claimed Task C, TestReviewer claimed Task D — all working in parallel
5. SecurityReviewer discovers a token leak → calls
   `send_team_message({ to: "broadcast", content: "Found exposed refresh token in /auth/callback" })`
6. Other members receive this message in their next `prepareStep` and adjust their work accordingly

### ④ Monitor — Lead Checks Progress

While members work, the Lead periodically calls `team_status` to get structured data:

```json
{
  "members": [
    { "name": "SecurityReviewer", "status": "running" },
    { "name": "PerfAnalyzer", "status": "running" },
    { "name": "TestReviewer", "status": "completed" }
  ],
  "tasks": [
    { "title": "Map auth endpoints", "status": "completed" },
    { "title": "Static security scan", "status": "in_progress" },
    { "title": "Profile hot paths", "status": "completed" },
    { "title": "Check test coverage", "status": "completed" },
    { "title": "Write summary report", "status": "blocked" }
  ],
  "pendingMessages": 1
}
```

If someone is stuck, Lead sends a `send_team_message` with guidance. The Team Card in the user's chat updates in
real-time through `TOOL_STREAM` events — the user sees progress without Lead having to say anything.

### ⑤ Synthesize — Lead Produces the Final Deliverable

Once all tasks are complete (or Task E is claimed and finished by a member), the Lead reads the results from
`team_status`, synthesizes findings across all three reviewers, and writes the final response to the user: "Here are the
findings from the auth module review: 3 security issues, 2 performance bottlenecks, 87% test coverage..."

### ⑥ Dissolve — Cleanup

Lead calls `dissolve_team`. All member streams are stopped (`AbortController.abort()`), the coordinator marks the team
as `"completed"`, and the Team Card shows the terminal state. The Zustand store auto-cleans the entry after 5 minutes.

### How It Works Under the Hood

The team tools use the same `createTools()` function, called twice with different contexts:

- **For Lead**: `ctx.team = {}` (feature enabled, no member identity) → returns 5 Lead tools
- **For each Member**: `ctx.team = { memberId, teamId }` → returns 3 Member tools

Service instances (`coordinator`, `execution`) are NOT carried on `ctx.team` — they're process-wide singletons resolved
via `getTeamServices()` from the `team-registry`. The context only carries per-call **identity**.

The execution service creates each member's context and launches it through `agentFactory` with `kind: "team-member"`,
which selects `TEAM_MEMBER_PROMPT` instead of `MAIN_PROMPT`. See the architecture diagram for the full component map.

---

## Key Mechanisms

### Task Dependency Resolution

When Lead creates tasks with dependencies, the coordinator resolves statuses automatically:

`pending → blocked → claimable → in_progress → completed`

- A task with unfinished dependencies stays `blocked`
- When all dependencies complete, it transitions to `claimable`
- A member claims it via conditional update (`WHERE status = 'claimable'`) — atomic, prevents double-claiming
- On completion, the coordinator re-scans downstream tasks and unblocks any that are now satisfied

### Member Communication

Members receive messages through the `prepareStep` hook — not through a separate channel. Before each LLM call, the hook
checks the coordinator's mailbox, consumes unread messages, and injects them as `<system-reminder>` text. It also checks
for newly claimable tasks and notifies the member. This reuses the existing reminder mechanism with zero new
infrastructure.

### Context Isolation

| Property         | Lead Agent                             | Team Member                      |
| ---------------- | -------------------------------------- | -------------------------------- |
| Prompt           | `MAIN_PROMPT` + team tool instructions | `TEAM_MEMBER_PROMPT`             |
| History          | Full conversation                      | Initial prompt only              |
| Sandbox          | Parent workspace                       | `.team/{teamId}/{name}/`         |
| Tools            | All + Lead team tools                  | Sandbox + claim/complete/message |
| User interaction | Yes                                    | No                               |
| Nested agents    | Yes (`task`)                           | No                               |

---

## Client-Side

### Team Card

The key UX insight: **a team should appear as one evolving entity in the chat**, not a series of redundant status
snapshots. `spawn_team` renders the **one and only** team card, subscribed to `useTeamStore`. All other tools render
minimal inline badges. `team_status` renders just "✓ Status refreshed" while silently refreshing the store.

### Data Channels

Data flows from backend to frontend through two channels:

**Tool Output (synchronous)** — When the LLM calls a team tool, the output is returned as a standard `ToolUIPart`. The
tool's React component writes to `useTeamStore` via `useEffect`. Handles `spawn_team`, `create_team_task`,
`team_status`, `dissolve_team`.

**DataPartEvent (asynchronous push)** — When a member's status changes in the background, `TeamExecutionService` pushes
a `TOOL_STREAM` event with `kind: "team"`. The client's `use-task-events.ts` detects `chunk.kind === "team"` and
dispatches to `useTeamStore`. The Team Card re-renders instantly.

| Source                       | Trigger              | Store Action                      |
| ---------------------------- | -------------------- | --------------------------------- |
| `spawn_team` output          | Team created         | `initTeam()`                      |
| `create_team_task` output    | Task added           | `addTask()`                       |
| `team_status` output         | LLM checks status    | `updateTeam()` (full refresh)     |
| `dissolve_team` output       | Team dissolved       | `dissolveTeam()`                  |
| Backend `TOOL_STREAM` events | Member status change | `updateMember()` / `updateTask()` |

---

## Database

Four tables, all cascading from the parent `team` table:

- **team** — one per team session, references the parent conversation task
- **team_member** — each spawned member (including the auto-registered Lead)
- **team_task** — shared work items with status, dependencies (JSONB), and result
- **team_message** — inter-member messages with read tracking

Task claiming uses a conditional `UPDATE ... WHERE status = 'claimable'` for atomicity.

---

## Tier Gating

Agent Team is controlled by the `"team"` config key, currently enabled only for the **ultra** tier. The `"team"` key
maps to 7 tool names in `TOOL_KEY_TO_NAMES`. Admin can enable it for other tiers via the Settings UI.
