/**
 * Subagent definition + run-record contracts.
 *
 * A `SubagentDefinition` is a code- or DB-defined subagent type the `task` tool can
 * spawn; a `SubagentRecord` is one completed run of it (read at loop end for usage
 * accounting). Kept in the tool package because `ToolContext.subagentRecords` exposes
 * them to tools' execute, and `ToolBuildDeps`/tools reference the definition.
 */

import type { LanguageModelUsage, StopCondition, ToolSet } from "ai";

import type { ModelRef } from "@aibuddy/common";

export interface SubagentDefinition {
  /** Agent slug（如 "general" / "coding"）—— 作为工具 schema 里的 enum 值。 */
  type: string;
  /** 人类可读描述 —— LLM 据此选 spawn 哪个 subagent。 */
  description: string;
  /** 对话模型 + 其 window（`ModelRef`，与 `compactionModel` 同型）。window 驱动压缩阈值。 */
  model: ModelRef;
  /** 步数上限。 */
  maxSteps: number;
  /** 可用工具 config keys。 */
  toolKeys: string[];
  /** 停止条件（业务层解析）。 */
  stopConditions: StopCondition<ToolSet>[];
  /** 压缩模型 + 其 window —— 随 tier 继承；subagent 长 ReAct loop 也需压缩防 OOM。 */
  compactionModel: ModelRef;
  /** Agent 专属 instructions（来自 DB agent 记录）。 */
  instructions?: string;
}

export interface SubagentRecord {
  def: SubagentDefinition;
  toolCallId: string;
  description: string;
  steps: number;
  usage: LanguageModelUsage;
  status: "completed" | "error" | "aborted";
  startedAt: number;
  completedAt: number;
}
