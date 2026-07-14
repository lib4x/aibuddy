import { zodSchema } from "ai";

import {
  writeTodosBaseConfig,
  writeTodosInputSchema,
  type TodoItem,
  type WriteTodosOutput,
} from "@zapvol/common/tools/write-todos.tool";

import { defineTool } from "./define-tool";
import type { ServerToolConfig, ToolBuildDeps } from "./types";

const WRITE_TODOS_INSTRUCTIONS = `### Planning: \`write_todos\`

\`write_todos\` tracks a multi-stage task as a checklist. Reach for it when a task needs 3+ distinct steps
or the user hands you several tasks; skip it for single-step or conversational work.

- **Send the full list every call.** Each call replaces the state — always resend EVERY todo with its
  current status, not just the ones that changed. A todo you leave out is dropped from the plan.
- **Exactly one \`in_progress\`.** Mark a stage \`in_progress\` before you start it, and \`done\` the moment its
  work is finished and verified. Never batch completions; never run two stages at once. For parallel work,
  issue concurrent \`task\` calls and track the synthesis as a single todo.
- **Advance in one call.** When the current stage's real work is finished, the same call marks it \`done\` AND
  the next stage \`in_progress\`. Don't call \`write_todos\` until that work is actually done and verified.
- **Only mark \`done\` when it truly is** — not while tests fail, output is partial, or an error is unresolved.
  If you're blocked, keep the stage \`in_progress\` (or add a new todo naming the blocker).
- **One verifiable output per stage.** If a stage can't name a single concrete output, split it — "research
  and write the report" is two stages. The first stage should also state the delivery spec: the format,
  scope, and quality bar the final output must meet.
- **Re-plan freely.** To change the plan, just send the new full list: keep the completed stages you want,
  drop or rewrite the rest, and give genuinely new stages new ids.
- **Close before you deliver.** The \`write_todos\` call that marks the final stage \`done\` comes *before* your
  closing response — never leave a stage \`in_progress\` while writing your final answer.

Example — call 1 starts stage 1; call 2 finishes it and opens stage 2. Note the full list is resent each time:

\`\`\`json
// call 1
{ "todos": [
  { "id": "1", "content": "Research competitor pricing", "status": "in_progress" },
  { "id": "2", "content": "Draft the pricing proposal", "status": "pending" }
]}
// call 2 — stage 1's research is done and verified
{ "todos": [
  { "id": "1", "content": "Research competitor pricing", "status": "done" },
  { "id": "2", "content": "Draft the pricing proposal", "status": "in_progress" }
]}
\`\`\``;

const WRITE_TODOS_DESCRIPTION = `Manage a sequential todo checklist for a multi-stage task. Each call REPLACES the full state — always resend every todo (including unchanged and completed ones) with its current status; a todo you omit is dropped. Keep exactly one todo \`in_progress\`; when a stage finishes, mark it \`done\` and the next \`in_progress\` in the same call — and only mark \`done\` once its work is verified. Use for tasks with 3+ distinct steps; skip trivial or conversational ones. To re-plan, resend the full list with the stages you want.`;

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
 * `buildStageDirective`, this is injected per-step from the live `ctx.todos` by prepareStep (a
 * keyed reminder, outside the cache prefix) — NOT returned in the tool output. Exported for that
 * caller. It is the sole model-facing signal: the tool output carries only the merged `todos`,
 * and the silent server repairs surface nothing else.
 */
export function buildTodoDirective(todos: TodoItem[]): string {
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

        // No `message`: the standing directive is injected per-step from `ctx.todos` by prepareStep
        // (buildTodoDirective). Repairs above are silent — the merged `todos` are the sole output.
        return { todos: merged };
      },
    }),
  }),
};
