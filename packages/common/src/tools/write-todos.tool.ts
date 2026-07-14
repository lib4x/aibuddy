/**
 * Write Todos 工具 - 共享定义
 */

import { z } from "zod";

import { TOOL_NAME_WRITE_TODOS } from "../ai/constants";
import type { BaseToolConfig } from "../types/tool";

export const todoItemSchema = z.object({
  content: z.string().min(1).describe("The task description or content"),
  status: z
    .enum(["pending", "in_progress", "done"])
    .describe("Current status (typical flow: pending → in_progress → done)"),
  id: z.string().min(1).describe("Stable identifier that persists across calls (e.g. '1', '2')"),
});

export const writeTodosInputSchema = z.object({
  todos: z.array(todoItemSchema).describe("Full list of ALL todos with current statuses — never omit items"),
});

export type TodoItem = z.infer<typeof todoItemSchema>;
export type WriteTodosInput = z.infer<typeof writeTodosInputSchema>;

export function getDisplayTodo(todos: TodoItem[] | undefined): TodoItem | undefined {
  if (!todos || todos.length === 0) return undefined;

  const inProgress = todos.find((todo) => todo.status === "in_progress");
  if (inProgress) return inProgress;

  for (let i = todos.length - 1; i >= 0; i--) {
    if (todos[i].status === "done") {
      return todos[i];
    }
  }

  return todos[0];
}

export type WriteTodosOutput = {
  /** Merged todos — authoritative source (may differ from input: server silently restores omitted
   *  done items, dedupes ids, enforces one in_progress, and auto-advances when none is active). */
  todos: TodoItem[];
  // NOTE: no `message` — the standing "work on stage X" directive is injected per-step from the
  // live todos by prepareStep (buildTodoDirective), not baked into this persisted output. The
  // frontend timeline reads only `todos`; there is no per-call correction channel.
};

export const writeTodosBaseConfig: BaseToolConfig<typeof writeTodosInputSchema> = {
  name: TOOL_NAME_WRITE_TODOS,
  inputSchema: writeTodosInputSchema,
};
