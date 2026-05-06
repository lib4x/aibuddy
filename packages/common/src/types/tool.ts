/**
 * 工具类型定义
 */

import type { ChatAddToolApproveResponseFunction, ChatAddToolOutputFunction, DynamicToolUIPart, ToolUIPart } from "ai";
import type { z } from "zod";

import type { ToolName } from "../ai/constants";
import type { ZapvolMessage } from "./ai";

/**
 * 工具展示模式
 */
export type ToolDisplayMode = "inline" | "hitl" | "panel" | "modal";

/**
 * Tool Part 类型 — ToolUIPart 和 DynamicToolUIPart 的联合
 *
 * 共享字段: toolCallId, state, input, output
 */
export type ZapvolToolPart = ToolUIPart | DynamicToolUIPart;

/**
 * 工具组件 Props
 */
export interface ToolComponentProps<TOutput = unknown> {
  part: ZapvolToolPart & { output?: TOutput };
  addToolOutput?: ChatAddToolOutputFunction<ZapvolMessage>;
  addToolApprovalResponse?: ChatAddToolApproveResponseFunction;
}

export interface ToolInlineComponentProps {
  part: ZapvolToolPart;
  isSelected?: boolean;
  addToolOutput?: ToolComponentProps["addToolOutput"];
  addToolApprovalResponse?: ToolComponentProps["addToolApprovalResponse"];
}

/**
 * 辅助类型：从 Zod schemas 推断输入类型
 */
export type InferInput<T extends z.ZodType> = z.infer<T>;

// ============================================================
// 工具定义类型
// ============================================================

export interface BaseToolConfig<TInput extends z.ZodTypeAny> {
  name: ToolName;
  inputSchema: TInput;
}

export interface ToolEntry {
  mid: string;
  index: number;
  part: ZapvolToolPart;
}
