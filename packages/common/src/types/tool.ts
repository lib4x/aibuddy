/**
 * 工具类型定义
 */

import type { DynamicToolUIPart, ToolUIPart } from "ai";
import type { z } from "zod";

import type { ToolName } from "../ai/constants";
import type { SandboxCapabilityKey } from "./sandbox";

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
  part: ZapvolToolPart;
  addToolOutput?: (
    params:
      | {
          state?: "output-available";
          tool: ToolName;
          toolCallId: string;
          output: TOutput;
          errorText?: never;
        }
      | {
          state: "output-error";
          tool: ToolName;
          toolCallId: string;
          output?: never;
          errorText: string;
        },
  ) => Promise<void>;
  addToolApprovalResponse?: (...args: unknown[]) => void;
}

export interface ToolInlineComponentProps {
  part: ZapvolToolPart;
  isSelected?: boolean;
  addToolOutput?: ToolComponentProps["addToolOutput"];
  addToolApprovalResponse?: ToolComponentProps["addToolApprovalResponse"];
}

/**
 * 辅助类型：从 Zod schema 推断输入类型
 */
export type InferInput<T extends z.ZodType> = z.infer<T>;

// ============================================================
// 工具定义类型
// ============================================================

export interface BaseToolConfig<TInput extends z.ZodTypeAny> {
  name: ToolName;
  inputSchema: TInput;
}

export interface CompactHint {
  budget: number;
  level: "summary" | "truncate";
}

export interface CompactResult {
  input?: Record<string, unknown>;
  output?: Record<string, unknown>;
  /** 压缩节省的 token 数（可选）。若提供则直接使用，否则按压缩前后字符差 / 4 估算。 */
  tokenReduction?: number;
}

export interface ServerToolConfig<TInput extends z.ZodTypeAny = z.ZodTypeAny, TOutput = unknown> {
  name: string;
  inputSchema?: TInput;
  requiredCapabilities?: SandboxCapabilityKey[];
  prompt: (context: any) => Promise<string>;
  createTools: (context: any) => Promise<Record<string, unknown>>;
  toClientOutput?: (output: TOutput) => unknown;
  compact?: (toolName: string, input: z.infer<TInput>, output: TOutput, hint: CompactHint) => CompactResult | undefined;
}

export interface ToolEntry {
  mid: string;
  index: number;
  part: ZapvolToolPart;
}
