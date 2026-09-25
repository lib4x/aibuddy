/**
 * Subagent definition + run-record contracts.
 *
 * A `SubagentDefinition` is a code- or DB-defined subagent type the `task` tool can
 * spawn; a `SubagentRecord` is one completed run of it (read at loop end for usage
 * accounting). Kept in the tool package because `ToolContext.subagentRecords` exposes
 * them to tools' execute, and `ToolBuildDeps`/tools reference the definition.
 */

import type { LanguageModelUsage, StopCondition, ToolSet } from "ai";

import type { KnowledgeDocInfo, ModelRef } from "@aibuddy/common";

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

/** Inputs needed to resolve a built-in subagent for one tier/task. */
export interface BuiltInSubagentDeps {
  allowedTools: readonly string[];
  defaultModelId: string;
  /** Context window of `defaultModelId` — agentLoop needs it for compaction thresholds. */
  defaultContextWindow: number;
  /** Tier-level compaction (cheap) model + window — shared across all subagents on this tier. */
  compactionModel: ModelRef;
  maxSteps?: number;
  /**
   * The run's knowledge scope — the task's attached docs, else the user's whole visible base (ready docs
   * only). Empty / absent ⇒ no knowledge subagent. The knowledge blueprint renders it into its description
   * so the main agent can tell which questions the base covers.
   */
  knowledgeDocs?: readonly KnowledgeDocInfo[];
}

/**
 * The capability-specific half of a built-in subagent — everything only the owning
 * capability knows (identity, tool surface, role prompt, step budget). The ENGINE
 * adds the run-neutral half (model/compaction from the tier, the canonical stop stack)
 * to turn this into a full `SubagentDefinition` — so a capability package never imports
 * engine internals (stop conditions, model resolution) and stays a clean leaf.
 */
export interface BuiltInSubagentBlueprint {
  /** Slug — matches the registration's `type`. */
  type: string;
  /** Human-readable description — the LLM picks a subagent by this. */
  description: string;
  /** Config keys this subagent may use. The engine collapses planning + derives stop conditions. */
  toolKeys: readonly string[];
  /** Step cap (the capability resolves its own default from `deps`). */
  maxSteps: number;
  /** Role-specific instructions. */
  instructions?: string;
}

/**
 * A built-in (code-defined) subagent a capability package contributes to the engine.
 * The capability OWNS its subagent (like it owns its tool) and registers this at boot;
 * core stays generic — it never names a specific capability. Mirrors `ServerToolConfig`:
 * a declarative registration the engine resolves per run.
 */
export interface BuiltInSubagentRegistration {
  /** Slug — the `task`-tool enum value, and used to skip DB agents that would shadow this built-in. */
  type: string;
  /** Config keys that live ONLY inside this subagent's loadout — stripped from the main agent's direct toolkit. */
  internalOnlyTools?: readonly string[];
  /** Resolve the capability-specific blueprint for a tier/task; null when the gate (tier tool / attached docs) is unmet. */
  create(deps: BuiltInSubagentDeps): BuiltInSubagentBlueprint | null;
}
