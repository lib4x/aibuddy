import { zodSchema } from "ai";
import { defineTool } from "./define-tool";

import {
  writeTodosBaseConfig,
  writeTodosInputSchema,
  type TodoCorrection,
  type TodoItem,
  type WriteTodosOutput,
} from "@zapvol/common/tools/write-todos.tool";

import { wrapTaskReminder } from "../context";
import type { ServerToolConfig, ToolBuildDeps } from "./types";

const WRITE_TODOS_INSTRUCTIONS = `### Planning: \`write_todos\`

\`write_todos\` is a **sequential** checkpoint list — exactly one stage runs at a time. The server demotes any extra
\`in_progress\` items to \`pending\`. **Never use multiple \`in_progress\` items to express parallel work.** For
parallel subtasks, issue concurrent \`task\` calls (or spawn a team if available); track the synthesis stage as a
single todo if you want.

#### Stage Design

- Each stage must have a **clear goal and verifiable output**.
- The first stage creation should include a **delivery specification**: the format, content scope, and quality criteria
  the final output must meet.

#### Re-planning

When re-planning is triggered (per workflow rules), update the todo list accordingly: keep completed stages unchanged,
revise the failed stage and remaining pending stages.

#### Closing the plan

Closing the plan is part of delivery. Never write your final answer while a stage is still \`in_progress\` — a lingering
\`in_progress\` stage means the plan isn't closed. The last \`write_todos\` call, marking the final stage \`done\`, comes
**before** your closing response, not after.`;

const WRITE_TODOS_DESCRIPTION = `Manage a sequential todo list that tracks multi-stage task execution.
Each call replaces the full state — send ALL items every time.

## When to Use

Use when the task involves multiple steps and intermediate outputs need verification.
Skip for simple tasks that can be completed in one step (fact lookups, single operations, conversational replies, simple calculations).

## Rules

- **Status flow**: \`pending → in_progress → done\` (forward only, never backward).
- Every call must include the **FULL** list of ALL todos — omitted items = data loss.
- Only ONE item may be \`in_progress\` at a time.
- First call: mark the first stage \`in_progress\` immediately.

## Stage Transition (CRITICAL)

After FULLY completing the current stage's actual work, mark current → done AND next → in_progress in ONE call.

Do NOT call write_todos until the stage's actual work is finished and output is verified.

## Server Auto-corrections

When invariants are violated, the server returns \`corrections[]\`:

| action                  | trigger                      | what server does            | you should                          |
|-------------------------|------------------------------|-----------------------------|-------------------------------------|
| \`restore_done\`          | done item omitted            | restores it automatically   | never omit done items               |
| \`block_status_rollback\` | done/in_progress status regressed | reverts to original state   | use a new id to revise              |
| \`block_content_change\`  | done item content modified        | discards content change     | use a new id to add revised stages  |
| \`drop_in_progress\`      | in_progress item removed     | accepts as re-planning      | proceed with revised plan           |
| \`demote_extra_active\`   | >1 item in_progress          | demotes extras to pending   | mark one done before advancing next |
| \`promote_next_pending\`  | 0 items in_progress          | promotes first pending      | continue executing it               |
| \`drop_duplicate_id\`     | duplicate ids in list        | keeps first, drops rest     | use unique ids                      |

## Re-planning

Done items are **immutable** — status and content cannot change. To re-plan:

- Keep all done items unchanged (they will be auto-restored if omitted).
- You may remove in_progress and pending items freely.
- Use **new ids** for new stages.

\`\`\`json
{ "todos": [
  { "id": "1", "content": "Research competitors", "status": "done" },
  { "id": "3", "content": "Analyze market data (revised)", "status": "in_progress" },
  { "id": "4", "content": "Write final report", "status": "pending" }
]}
\`\`\`

## Example: Full Lifecycle

**Call 1** — Plan created, first stage starts:

\`\`\`json
{ "todos": [
  { "id": "1", "content": "Research competitor pricing", "status": "in_progress" },
  { "id": "2", "content": "Draft pricing proposal", "status": "pending" },
  { "id": "3", "content": "Create comparison spreadsheet", "status": "pending" }
]}
\`\`\`

**Call 2** — Stage 1 complete, advance stage 2:

\`\`\`json
{ "todos": [
  { "id": "1", "content": "Research competitor pricing", "status": "done" },
  { "id": "2", "content": "Draft pricing proposal", "status": "in_progress" },
  { "id": "3", "content": "Create comparison spreadsheet", "status": "pending" }
]}
\`\`\`

Continue this pattern: complete work → mark done + advance next → repeat until all items are done.

## Do NOT

- Call write_todos before the current stage's work is actually complete.
- Omit any todo item from the list.
- Change the content or status of a done item (use a new id instead).
- Mark multiple items as in_progress in one call.`;

/** Deduplicate incoming todos by id: keep the first occurrence, record duplicates. */
function deduplicateTodos(todos: TodoItem[]): { deduped: TodoItem[]; corrections: TodoCorrection[] } {
  const corrections: TodoCorrection[] = [];
  const deduped: TodoItem[] = [];
  const seenIds = new Set<string>();

  for (const item of todos) {
    if (seenIds.has(item.id)) {
      corrections.push({
        todoId: item.id,
        content: item.content,
        action: "drop_duplicate_id",
        message: "Duplicate id — only the first occurrence was kept.",
      });
    } else {
      seenIds.add(item.id);
      deduped.push(item);
    }
  }

  return { deduped, corrections };
}

/**
 * Merge incoming todos with previous state.
 *
 * Rules:
 * - done items are fully immutable: missing → auto-restored, status/content changes → blocked
 * - in_progress items missing → allowed (re-planning), recorded as drop_in_progress
 * - pending items missing → allowed (plan simplification)
 * - New ids → appended after existing items
 */
function mergeTodos(
  previous: TodoItem[] | undefined,
  incoming: TodoItem[],
): { merged: TodoItem[]; corrections: TodoCorrection[] } {
  if (!previous || previous.length === 0) {
    return { merged: incoming, corrections: [] };
  }

  const corrections: TodoCorrection[] = [];
  const incomingById = new Map(incoming.map((t) => [t.id, t]));
  const merged: TodoItem[] = [];

  // Process previous items: update or restore
  for (const prev of previous) {
    const inc = incomingById.get(prev.id);
    if (inc) {
      // Done items are fully immutable — block status regression AND content changes
      if (prev.status === "done" && (inc.status !== "done" || inc.content !== prev.content)) {
        merged.push(prev);
        const contentChanged = inc.content !== prev.content;
        const statusChanged = inc.status !== "done";
        corrections.push({
          todoId: prev.id,
          content: prev.content,
          action: statusChanged ? "block_status_rollback" : "block_content_change",
          message:
            contentChanged && statusChanged
              ? `Done items are immutable. Status "${inc.status}" and content "${inc.content}" were both discarded.`
              : contentChanged
                ? `Done items are immutable. Your replacement content "${inc.content}" was discarded. Use a new id to add new stages.`
                : `Cannot revert done item to "${inc.status}". Done stages are immutable.`,
        });
      } else if (prev.status === "in_progress" && inc.status === "pending") {
        // Block in_progress → pending regression (status only moves forward)
        merged.push(prev);
        corrections.push({
          todoId: prev.id,
          content: prev.content,
          action: "block_status_rollback",
          message: `Cannot revert in-progress item to "pending". Status only moves forward. Mark it done or remove it for re-planning.`,
        });
      } else {
        merged.push(inc);
      }
      incomingById.delete(prev.id);
    } else {
      // Missing from incoming
      if (prev.status === "done") {
        merged.push(prev);
        corrections.push({
          todoId: prev.id,
          content: prev.content,
          action: "restore_done",
          message: "Restored: this done item was missing from input.",
        });
      } else if (prev.status === "in_progress") {
        // Allow removal — model intentionally dropped this during re-planning
        corrections.push({
          todoId: prev.id,
          content: prev.content,
          action: "drop_in_progress",
          message: "In-progress item was removed during re-planning.",
        });
      }
      // pending items: allow removal (plan simplification)
    }
  }

  // Append new items
  for (const [, item] of incomingById) {
    merged.push(item);
  }

  return { merged, corrections };
}

/**
 * Enforce status invariant: at most one in_progress item (mutates in place).
 *
 * Done items are accepted regardless of position — the model is the executor
 * and its completion claims are trusted to ensure forward progress.
 */
function enforceStatusOrder(todos: TodoItem[], corrections: TodoCorrection[]): void {
  let foundInProgress = false;
  for (const item of todos) {
    if (item.status === "in_progress") {
      if (foundInProgress) {
        item.status = "pending";
        corrections.push({
          todoId: item.id,
          content: item.content,
          action: "demote_extra_active",
          message: "Only one item can be in-progress at a time. This was demoted to pending.",
        });
      }
      foundInProgress = true;
    }
  }
}

/**
 * Auto-promote the first pending item to in_progress if no item is currently active.
 * Prevents wasted turn-trips when the model marks one stage done but forgets to advance.
 */
function autoPromote(todos: TodoItem[], corrections: TodoCorrection[]): void {
  const hasInProgress = todos.some((t) => t.status === "in_progress");
  if (hasInProgress) return;

  const firstPending = todos.find((t) => t.status === "pending");
  if (!firstPending) return;

  // Only auto-promote when there's at least one done item (not on first plan creation)
  const hasDone = todos.some((t) => t.status === "done");
  if (!hasDone) return;

  firstPending.status = "in_progress";
  corrections.push({
    todoId: firstPending.id,
    content: firstPending.content,
    action: "promote_next_pending",
    message: "Auto-promoted to in-progress since no stage was active.",
  });
}

/** Build the <task_reminder> payload returned to the model in the tool result. */
function buildStageReminder(todos: TodoItem[]): string {
  const done = todos.filter((t) => t.status === "done").length;
  const total = todos.length;
  const current = todos.find((t) => t.status === "in_progress");
  const next = todos.find((t) => t.status === "pending");

  let body: string;
  if (done === total) {
    body =
      total === 0
        ? "No stages defined. Add at least one todo with status in_progress."
        : "All stages complete. Deliver the final output to the user now.";
  } else if (current) {
    const stage = done + 1;
    body = next
      ? `[Stage ${stage}/${total}] Execute "${current.content}" to completion first — only after output is verified, call write_todos once to mark "${current.content}" done and "${next.content}" in_progress.`
      : `[Stage ${stage}/${total}] Execute "${current.content}" to completion first (final stage) — only after output is verified, mark done then deliver to user.`;
  } else {
    body = `[Stage ${done + 1}/${total}] No active stage — mark the first pending item as in_progress to begin.`;
  }

  return wrapTaskReminder(body);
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
        // in-place mutation below (e.g. enforceStatusOrder demoting status) would leak into
        // the persisted tool part's `input` field and produce a self-contradictory trace.
        todos = todos.map((t) => ({ ...t }));

        const { deduped, corrections: dedupCorrections } = deduplicateTodos(todos);
        const { merged, corrections } = mergeTodos(ctx.todos, deduped);
        corrections.push(...dedupCorrections);
        autoPromote(merged, corrections);
        enforceStatusOrder(merged, corrections);

        ctx.todos = merged;

        return {
          message: buildStageReminder(merged),
          todos: merged,
          ...(corrections.length > 0 && { corrections }),
        };
      },
    }),
  }),
};
