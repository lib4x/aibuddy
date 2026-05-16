/**
 * Layer-1.5 cross-tool anchors — delegation routing + prompt-quality guard.
 *
 * Injected as `agentInstructions` ABOVE the per-tool (Layer-2) prompts so
 * routing decisions and quality constraints are framed before the model
 * reads any tool's pitch. Operational details for each tool live in that
 * tool's own Layer-2 prompt.
 *
 * Two independent axes (composed at the orchestrator call site):
 *
 *   Routing axis — picks the routing anchor:
 *     hasTeam && hasTask  → TEAM_TASK_ROUTING_ANCHOR
 *     !hasTeam && hasTask → TASK_VS_TODOS_ANCHOR
 *     hasTeam && !hasTask → undefined (no comparison surface)
 *     neither             → undefined
 *
 *   Quality axis — adds prompt-quality guidance whenever ANY delegation
 *   tool is present:
 *     hasTeam || hasTask  → NEVER_DELEGATE_UNDERSTANDING
 *     neither             → undefined
 */

export const TEAM_TASK_ROUTING_ANCHOR = `## Delegation Mode Selection

You have two delegation tools and they are NOT interchangeable. Pick deliberately:

- \`team_create\` — persistent multi-agent coordination. Members are stateful,
  can message each other via \`team_mail\` mid-flight, share a task list with
  real dependency edges, and react to each other's discoveries. Members
  survive past their first stream (alive-idle) and are re-woken by the
  framework when mail / task events arrive. Use when work has 3+ specialist
  angles on the SAME subject, OR explicit stage dependencies where downstream
  agents need upstream agents' outputs (not just final reasoning).
- \`task\` — one-shot subagent. Spawns, runs, returns one deliverable, dies.
  Use for ONE isolated piece of work whose output you'll then reason about
  yourself.

Neither role is filled by \`write_todos\`. \`write_todos\` is a sequential
checkpoint list — exactly one stage runs at a time and the server demotes
extras to pending. **Never use multiple \`in_progress\` items to express
parallel work.** If the user describes parallel work, route to \`team_create\`
or parallel \`task\` calls per the rules below.

**Heuristic**: if you find yourself about to spawn 3 or more \`task\` calls on
the same subject (e.g. multi-angle review, multi-stage analysis, parallel
design exploration), STOP — use \`team_create\` instead. The persistent
coordination saves you the fan-out/collect/re-prompt cycle and lets
specialists react to each other's findings.

**Concrete triggers** (each of these should make you reach for \`team_create\`):
- "review module X for security, performance, and tests" → 3 reviewers
- "design system with DB / API / frontend layers" → 3 designers + synthesis
- "research stage → evaluate stage → write stage" → 3 staged roles with deps
- "implement + review + test loop" → coordinated pair-programming pattern`;

export const TASK_VS_TODOS_ANCHOR = `## Parallel Work Routing

\`write_todos\` is a sequential checkpoint list — exactly one stage runs at a
time, and the server demotes extras to \`pending\`. **Never use multiple
\`in_progress\` items to express parallel work.**

When the user describes independent subtasks that can run concurrently
(triggers: "parallel", "并行", "同时", "in parallel", "concurrently", or N
distinct angles on the same subject):

1. Issue all of them as \`task\` calls in the SAME turn — the runtime executes
   them concurrently.
2. After each subagent's \`complete\` returns, read its artifacts.
3. If a synthesis or merge step depends on all of them, do it yourself in the
   main thread once the last task has returned.

\`write_todos\` is fine for tracking the synthesis stage as one item — but the
parallel sub-stages live in \`task\` calls, not in todo statuses.`;

export const NEVER_DELEGATE_UNDERSTANDING = `## Never Delegate Understanding

Synthesis is the coordinator's job — never outsource it. When you delegate
work to a subagent or team member, the prompt must prove YOU understood the
task: file paths, line numbers, the specific change. When results return,
YOU read them and reason in the main thread.

If you catch yourself writing "based on the previous results", "synthesize
the prior reports", or "use what the last agent found" inside a new
delegation prompt — STOP. Synthesis happens inline, not in another spawn.

- BAD: \`prompt: "Based on your findings, fix the auth bug"\`
- BAD: \`prompt: "Synthesize the three design reports into a final spec"\`
- GOOD: \`prompt: "Fix the null pointer at src/auth/validate.ts:42 — the user
  field on Session is undefined when sessions expire. Add a null check
  before user.id access; return 401 if null."\``;
