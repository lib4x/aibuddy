import { zodSchema } from "ai";

import {
  writeTodosBaseConfig,
  writeTodosInputSchema,
  type TodoItem,
  type WriteTodosOutput,
} from "@aibuddy/common/tools/write-todos.tool";

import { defineTool } from "@aibuddy/tool";
import type { ServerToolConfig, ToolBuildDeps } from "@aibuddy/tool";

const WRITE_TODOS_INSTRUCTIONS = `### Planning: \`write_todos\`

\`write_todos\` maintains a sequential checklist for a multi-stage task. Plan first, then execute: whenever
a task spans more than one distinct stage — or the user hands you several tasks — lay out the stages
before you start. Default to planning for any non-trivial task; skip it only for a single self-contained
action or a conversational reply. It is a discipline, not a scratchpad:

- **One verifiable output per stage.** If a stage can't name a single concrete output, split it —
  "research and write the report" is two stages. The opening stage also fixes the delivery spec: the
  format, scope, and quality bar the final output must meet.
- **One stage at a time.** Take a single stage to completion before opening the next; never run two at
  once. For parallel work, issue concurrent \`task\` calls and track their synthesis as one stage.
- **Done means verified.** A stage is done only once its output is produced and checked — never while
  tests fail, output is partial, or an error is unresolved. If blocked, keep it open (or add a todo
  naming the blocker).
- **Close before you deliver.** The final stage is marked done *before* your closing response — never
  leave a stage open while delivering.`;

const WRITE_TODOS_DESCRIPTION = `Manage a sequential todo checklist for a multi-stage task. Use whenever a task spans more than one distinct stage — default to planning for non-trivial work; skip only a single self-contained action or a conversational reply.

Each todo is \`{ id, content, status }\`, where status is \`pending\`, \`in_progress\`, or \`done\`.

- **Every call replaces the full state.** Always resend the ENTIRE list — every todo, including completed and unchanged ones, each with its current status. Any todo you omit from the array is dropped from the plan.
- **Keep exactly one \`in_progress\`.** That is the single stage you are currently working; never leave zero or two while work is ongoing.
- **Advance in one call.** When a stage's work is finished and verified, mark it \`done\` AND set the next stage \`in_progress\` in the same call. Don't call until that work is actually done.
- **Re-plan by resending.** To change the plan, send the new full list: keep the completed stages you want, drop or rewrite the rest, and give genuinely new stages new ids.

Example — call 1 opens stage 1; call 2 completes it and opens stage 2 (full list resent each time):
\`\`\`json
// call 1
{ "todos": [
  { "id": "1", "content": "Research competitor pricing", "status": "in_progress" },
  { "id": "2", "content": "Draft the pricing proposal", "status": "pending" }
]}
// call 2 — stage 1 done and verified
{ "todos": [
  { "id": "1", "content": "Research competitor pricing", "status": "done" },
  { "id": "2", "content": "Draft the pricing proposal", "status": "in_progress" }
]}
\`\`\``;

// The server trusts the model's full-list input and only applies the minimal SILENT repairs the
// frontend timeline needs to stay correct — no corrections are surfaced. The model self-corrects
// from the authoritative merged `todos` it gets back plus the per-step directive (buildTodoDirective).

/** Deduplicate incoming todos by id (keep first) — the timeline's id→row map needs unique ids. */
function deduplicateTodos(todos: TodoItem[]): TodoItem[] {
  const seen = new Set<string>();
  const out: TodoItem[] = [];
  for (const item of todos) {
    if (!seen.has(item.id)) {
      seen.add(item.id);
      out.push(item);
    }
  }
  return out;
}

/**
 * Merge incoming todos with previous state. The model owns the plan; we honor its input verbatim,
 * with one safety net: a previously-done item omitted from the input is silently restored in place,
 * so the timeline never loses a completed stage to a forgetful re-send. Omitted non-done items are
 * taken as intentional (re-plan / simplification); new ids are appended.
 */
function mergeTodos(previous: TodoItem[] | undefined, incoming: TodoItem[]): TodoItem[] {
  if (!previous || previous.length === 0) return incoming;

  const incomingById = new Map(incoming.map((t) => [t.id, t]));
  const merged: TodoItem[] = [];

  for (const prev of previous) {
    const inc = incomingById.get(prev.id);
    if (inc) {
      merged.push(inc); // honor the model's update verbatim (incl. reopening / editing)
      incomingById.delete(prev.id);
    } else if (prev.status === "done") {
      merged.push(prev); // silent restore — never drop a completed row
    }
    // omitted non-done item → intentionally dropped
  }

  for (const [, item] of incomingById) merged.push(item); // new ids appended
  return merged;
}

/** Keep at most one in_progress item (mutates in place) — extras demote to pending, silently. */
function enforceSingleActive(todos: TodoItem[]): void {
  let found = false;
  for (const item of todos) {
    if (item.status === "in_progress") {
      if (found) item.status = "pending";
      found = true;
    }
  }
}

/**
 * Auto-promote the first pending item to in_progress if none is active (mutates in place). Saves a
 * turn-trip when the model marks a stage done but forgets to advance. Skipped on first plan creation
 * (no done item yet) so the model's own "start stage 1" choice stands.
 */
function autoPromote(todos: TodoItem[]): void {
  if (todos.some((t) => t.status === "in_progress")) return;
  if (!todos.some((t) => t.status === "done")) return;
  const firstPending = todos.find((t) => t.status === "pending");
  if (firstPending) firstPending.status = "in_progress";
}

/**
 * The standing "which todo to work on now" directive, as plain text (UNWRAPPED). Like plan's
 * `buildStageDirective`, write_todos sets it as the keyed `"todos"` reminder from its own
 * `execute` (via `ctx.setReminder`); it persists across every step of the turn until the next
 * write_todos call updates it — NOT returned in the tool output. It is the sole model-facing
 * signal: the tool output carries only the merged `todos`, and the silent server repairs surface
 * nothing else.
 */
function buildTodoDirective(todos: TodoItem[]): string {
  const done = todos.filter((t) => t.status === "done").length;
  const total = todos.length;
  const current = todos.find((t) => t.status === "in_progress");
  const next = todos.find((t) => t.status === "pending");

  if (done === total) {
    return total === 0
      ? "No stages defined. Add at least one todo with status in_progress."
      : "All stages complete. Deliver the final output to the user now.";
  }
  if (current) {
    const stage = done + 1;
    return next
      ? `[Stage ${stage}/${total}] Execute "${current.content}" to completion first — only after output is verified, call write_todos once to mark "${current.content}" done and "${next.content}" in_progress.`
      : `[Stage ${stage}/${total}] Execute "${current.content}" to completion first (final stage) — only after output is verified, mark done then deliver to user.`;
  }
  return `[Stage ${done + 1}/${total}] No active stage — mark the first pending item as in_progress to begin.`;
}

export const writeTodosServerConfig: ServerToolConfig<typeof writeTodosInputSchema, WriteTodosOutput> = {
  ...writeTodosBaseConfig,
  instructions: async () => WRITE_TODOS_INSTRUCTIONS,
  createTools: async (_deps: ToolBuildDeps) => ({
    [writeTodosBaseConfig.name]: defineTool({
      description: WRITE_TODOS_DESCRIPTION,
      inputSchema: zodSchema(writeTodosInputSchema),
      execute: async ({ todos }, { context }): Promise<WriteTodosOutput> => {
        const ctx = context;
        if (!todos || !Array.isArray(todos)) {
          throw new Error("Invalid input: todos must be an array.");
        }

        // Detach from AI SDK's internal message state: it stores chunk.input by reference
        // (handleUIMessageStreamFinish → processUIMessageStream → updateToolPart), so any
        // in-place mutation below (e.g. enforceSingleActive demoting status) would leak into
        // the persisted tool part's `input` field and produce a self-contradictory trace.
        todos = todos.map((t) => ({ ...t }));

        const merged = mergeTodos(ctx.todos, deduplicateTodos(todos));
        autoPromote(merged);
        enforceSingleActive(merged);

        ctx.todos = merged;

        // No `message`: the standing directive rides the keyed `"todos"` reminder set here — it
        // persists across steps until the next write_todos call updates it. Cleared once every todo
        // is done. Repairs above are silent — the merged `todos` are the sole output.
        if (merged.some((t) => t.status !== "done")) ctx.setReminder("todos", buildTodoDirective(merged));
        else ctx.clearReminder("todos");
        return { todos: merged };
      },
    }),
  }),
};
