/**
 * Write Todos 工具 - 共享定义
 */

import { z } from "zod";

import { TOOL_NAME_WRITE_TODOS } from "../ai/constants";
import type { BaseToolConfig } from "../types/tool";

export const todoItemSchema = z.object({
  content: z.string().min(1).describe("The task description or content"),
  status: z.enum(["pending", "in_progress", "done"]).describe("Current status of the task"),
  id: z.string().min(1).describe("Unique identifier for the task"),
});

export const writeTodosInputSchema = z.object({
  todos: z.array(todoItemSchema).describe("Array of todo items to create or update"),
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
  completed: number;
  total: number;
  reminder?: string;
};

export const writeTodosBaseConfig: BaseToolConfig<typeof writeTodosInputSchema> = {
  name: TOOL_NAME_WRITE_TODOS,
  inputSchema: writeTodosInputSchema,
};
