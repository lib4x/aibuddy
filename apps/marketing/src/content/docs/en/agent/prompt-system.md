---
title: Prompt System
description:
  4-layer prompt assembly pipeline — system policy, tool instructions, memory, and environment with cache control and
  token budgeting
lang: en
order: 5
---

## Overview

The agent's system prompt is not a monolithic string — it is assembled from four layers by the `promptRegistry`, each
with a distinct owner, lifecycle, and token budget strategy. This design enables:

- **Separation of concerns** — Policy is immutable, tools are dynamic, environment is regenerated per-execution
- **Automatic tool integration** — Adding a new tool automatically includes its usage guidance
- **Cache optimization** — Anthropic ephemeral cache breakpoints reduce costs across multi-step runs
- **Transparent extension** — Agent-specific instructions and user memory slot in without modifying the core prompt

All prompt assembly logic resides in `@zapvol/backend/src/agent/prompts/` and `prompt-registry.ts`.

---

## Layer Architecture

![4-Layer Prompt System](/docs/images/agent-prompt-layers.svg)

### L1 — System Policy (Static)

The foundation layer defines the agent's identity, behavioral constraints, and workflow. It is immutable per agent
definition and typically consumes 1,500–3,000 tokens.

The registry selects between two prompt files based on the `kind` parameter passed through `agentFactory.create()`:

- **`kind: "main"`** (default) → `MAIN_PROMPT` from `main-prompt.ts` — full HITL workflow with `Clarify` and `Confirm`
- **`kind: "subagent"`** → `TASK_PROMPT` from `task-prompt.ts` — used by [task-tool subagents](/docs/en/agent/task);
  removes the Clarify stage and the Re-assess loop (no user to ask), mandates delivery via the `complete` tool, and
  forbids spawning further subagents. Otherwise structurally identical to `MAIN_PROMPT`.

Content structure (from `main-prompt.ts`):

| Section                | Purpose                                                                       |
| ---------------------- | ----------------------------------------------------------------------------- |
| **Role**               | Agent identity + personality traits                                           |
| **Policy Precedence**  | P0 (legal/privacy) → P1 (safety) → P2 (task integrity) → P3 (user preference) |
| **System Behavior**    | Tool permissions, `<system-reminder>` handling, prompt injection detection    |
| **Core Principles**    | Synthesize always, recover openly, no fabrication                             |
| **Workflow**           | `Assess → [Clarify] → [Plan] → Execute → Deliver` with triage rules           |
| **Todo List Protocol** | Stage progression rules, single source of truth for task state                |
| **Output Standards**   | Completeness, accuracy, synthesis, language consistency                       |
| **Forbidden Patterns** | Fabrication, discrimination, silent failures, prompt leakage                  |

Between L1 and L2, optional **Agent Instructions** are injected — per-agent custom instructions from the database that
specialize the agent's behavior beyond the core policy.

### L2 — Tool Instructions (Dynamic)

Built dynamically at each invocation by `toolRegistry.buildInstructionsText()`, which calls `prompt()` on every
registered tool config:

```typescript
// Inside toolRegistry.buildInstructionsText()
for (const key of toolKeys) {
  const config = configs[key];
  if (!config) continue;
  const text = await config.prompt(context);
  if (text.trim()) parts.push(text.trim());
}
return parts.join("\n\n");
```

This means adding a new tool with a `prompt()` method automatically includes its usage guidance. No manual prompt
editing required.

L2 token consumption is proportional to the number of enabled tools — a full-capability agent with built-in tools + MCP
tools consumes more L2 budget than a minimal agent. When many MCP tools are connected, the
[Tool Search](/docs/en/agent/tool-search) system defers their schemas to save context window.

### L3 — Memory / Context (Elastic)

The memory layer contains the full message history and any round compaction summaries from prior compressions. This is
the only layer that grows monotonically during execution — the [compaction system](/docs/en/agent/compaction) manages it
when token budget is exceeded.

If the user has stored memory content (preferences, project context), it is injected here via the `MEMORY_PARTIAL`
template.

### L4 — Environment (Regenerated)

The smallest layer, regenerated at each execution. It injects runtime context — current date, timezone, sandbox
runtime/platform, and workspace root path. These values come from the `ISandbox` instance, making the prompt
automatically adapt to different sandbox providers.

---

## Assembly Pipeline

The `promptRegistry.build()` method orchestrates assembly in strict order:

```
[1] MAIN_PROMPT or TASK_PROMPT (L1 — selected by `kind`)
    ↓
[1.5] Agent Instructions (optional — per-agent custom instructions from DB)
    ↓
[2] TOOL_INSTRUCTIONS_PARTIAL (L2 — dynamic tool prompts)
    ↓
[3] MEMORY_PARTIAL (L3 — user memory, optional)
    ↓
[4] Environment section (L4 — runtime context)
    ↓
sections.join("\n\n---\n\n")
    ↓
interpolatePrompt(composed, variables)  // Variable substitution
    ↓
createCachedInstructions(processed, model)  // Anthropic cache control
```

Each section is separated by horizontal rules (`---`) in the final output. Variables like `{{WORKSPACE}}` and
`{{CURRENT_DATE}}` are interpolated via a simple template engine (`interpolate.ts`).

---

## Cache Control Strategy

For Anthropic models, the system applies **ephemeral cache control** breakpoints to reduce cost on multi-step agent
runs. The Anthropic API charges less for cached prompt content, so strategic breakpoint placement matters.

### Instructions Caching

The entire assembled prompt is wrapped with Anthropic `ephemeral` cache control via `createCachedInstructions()`. For
non-Anthropic models, the instructions are passed as-is.

### Message Caching

During execution, `applyCacheControl()` adds breakpoints to messages following three rules:

1. **Always cache the last message** — highest hit rate on the next turn
2. **Cache last user message** if the last message isn't from the user — stable context during tool call sequences
3. **Midpoint checkpoint** for long conversations (>20 messages) — reduces re-processing of early context

This three-breakpoint strategy balances cache hit rate against the overhead of marking too many breakpoints.

---

## Token Budgeting

The four layers compete for the same context window. The budget strategy ensures they fit:

| Layer | Strategy                                                                                                                                                                           |
| ----- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| L1    | Fixed size — prompt is static, budget is known at design time                                                                                                                      |
| L2    | Proportional — grows with enabled tool count but bounded by the tool set size; [Tool Search](/docs/en/agent/tool-search) defers MCP schemas when they exceed 10% of context window |
| L3    | Elastic — starts small, grows with conversation, compressed by [compaction](/docs/en/agent/compaction) when input approaches the context limit (BUFFER-based trigger)              |
| L4    | Negligible — always < 500 tokens                                                                                                                                                   |

The compaction system uses an explicit BUFFER = `MIN_STEPS_BETWEEN_TRIGGERS × MAX_POST_PRECOMPACT_TOOL_TOKENS` (5 × 8K =
40K by default). `trigger = W_eff - BUFFER`, leaving room for L1 + L2 + L4 + the LLM's output generation. With a 200K
window, `trigger ≈ 137K` (~68%); with a 1M window, `trigger ≈ 937K` (~94%). The threshold is no longer a fixed
percentage — it scales with window size while reserving a "survive N more steps" headroom. See
[compaction](/docs/en/agent/compaction) for the full budget formula.
