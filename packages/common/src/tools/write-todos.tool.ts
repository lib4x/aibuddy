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
    .describe("Current status: pending → in_progress → done (forward only)"),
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

/** Records an auto-correction made during todo merge */
export type TodoCorrection = {
  todoId: string;
  content: string;
  action:
    | "restore_done"
    | "drop_in_progress"
    | "block_status_rollback"
    | "block_content_change"
    | "demote_extra_active"
    | "drop_duplicate_id"
    | "promote_next_pending";
  /** Actionable guidance for the model on how to fix or understand this correction */
  message?: string;
};

export type WriteTodosOutput = {
  message: string;
  /** Merged todos — authoritative source (may differ from input when model omits items) */
  todos: TodoItem[];
  /** Non-empty when server autocorrected the model's input */
  corrections?: TodoCorrection[];
};

export const writeTodosBaseConfig: BaseToolConfig<typeof writeTodosInputSchema> = {
  name: TOOL_NAME_WRITE_TODOS,
  inputSchema: writeTodosInputSchema,
};
