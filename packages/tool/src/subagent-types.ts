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

/**
 * RunSpec — the static composition of ONE agent run, shared by every run kind
 * (main-agent runtime, subagent, team member). A subagent is just another agent
 * run, so `SubagentDefinition` IS a RunSpec plus the delegation metadata (`type` /
 * `description`) the `task` tool needs to expose it to the model; the main-agent
 * `RuntimeConfig` (in core) is a RunSpec plus reasoning knobs. Frozen for the run's
 * duration (cache prefix): model + tool surface + step cap + stop conditions.
 */
export interface RunSpec {
  /** 对话模型 + 其 window（`ModelRef`）。window 驱动压缩阈值;实例由外层注入。 */
  model: ModelRef;
  /** 步数上限。 */
  maxSteps: number;
  /** 可用工具 config keys（spawn 时定死，run 期不可变）。 */
  toolKeys: readonly string[];
  /** 停止条件（业务层解析）。 */
  stopConditions: StopCondition<ToolSet>[];
}

export interface SubagentDefinition extends RunSpec {
  /** Agent slug（如 "general" / "coding"）—— 作为工具 schema 里的 enum 值。 */
  type: string;
  /** 人类可读描述 —— LLM 据此选 spawn 哪个 subagent。 */
  description: string;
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
