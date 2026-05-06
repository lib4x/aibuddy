/**
 * Tier Ct（live, per-step）与 Tier Cr（round 末预压缩）共用的 tool 压缩**前置规划**。
 *
 * 把"调 compactor 之前的确定性检查 + 入参标准化"集中到一处：
 *   1. 工具是否有注册 compactor（无则 `logger.warn` + 返回 null，不做默认 fallback）
 *   2. raw input / output 提取（state-aware：非 output-available 时 output 为 {}）
 *   3. size guard：rawTokens ≥ budget × 1.2 才有压缩余地
 *      用 `estimateTokens`（项目标准，tiktoken + image/file 固定开销）；budget 直接是 tokens 单位
 *
 * 任一检查不过返回 null，调用方原样保留 part；通过则返回 `{ compactor, input, output, hint }`，
 * 调用方据此叠加各自的副作用层 ——
 *
 *   Ct (`tiers/tool.ts`):       cache read → offload → compactor → cache write → applyCachedToPart
 *   Cr (`round-precompact.ts`): compactor → spread merge into part
 *                               （无 per-tool cache / offload；round 末 offloadRound 整轮落盘已覆盖恢复路径）
 *
 * **不**做的事（候选筛选 / 缓存 / offload / 结果套用）保留给调用方，因为 Ct 与 Cr 在这些环节的
 * 设计意图不同（per-tool 还是 per-round）。试图统一二者的副作用层会破坏 Cr "轻量、依赖 round-level
 * offload" 的架构假设。
 */

import { getToolName, type DynamicToolUIPart, type ToolUIPart } from "ai";

import type { CompactHint } from "@zapvol/common";

import type { Logger } from "../../logger";
import type { ToolCompactFn } from "../tools";
import { estimateTokens } from "./utils/messages";

type ToolPart = ToolUIPart | DynamicToolUIPart;

export interface ToolCompactionPlan {
  /** 工具的 compact 钩子（已确认非空） */
  compactor: ToolCompactFn;
  /** 标准化后的 input（原 nullish 已 ?? {}） */
  input: Record<string, unknown>;
  /** 标准化后的 output（state !== "output-available" 时为 {}） */
  output: Record<string, unknown>;
  /** 压缩 hint（{ budget, level }；budget 是 tokens） */
  hint: CompactHint;
  /** 压缩前的 raw input + output token 估算（estimateTokens，含 image/file 固定开销） */
  rawTokens: number;
}

/**
 * 检查并规划一次 tool 压缩调用。
 *
 * @param part         待压缩的 tool UIPart
 * @param compactors   工具注册表的 compact 钩子映射（一般来自 `toolRegistry.getCompactors()`）
 * @param budget       hint.budget（tokens 单位）；同时用作 size guard 阈值（rawTokens ≥ budget × 1.2）
 * @param level        hint.level（"truncate" 走 Ct 窄预算 / "summary" 走 Cr 宽预算）
 * @param logger       未注册 compactor 时的 warn 日志输出
 * @returns 通过所有检查的 ToolCompactionPlan；任一检查不通过返回 null
 */
export function planToolCompaction(
  part: ToolPart,
  compactors: Record<string, ToolCompactFn>,
  budget: number,
  level: CompactHint["level"],
  logger: Logger,
): ToolCompactionPlan | null {
  const toolName = getToolName(part);
  const compactor = compactors[toolName];
  if (!compactor) {
    logger.warn("compaction.tool_compactor_missing", { toolName, toolCallId: part.toolCallId });
    return null;
  }

  const hasOutput = part.state === "output-available";
  const rawInput = "input" in part ? part.input : undefined;
  const rawOutput = hasOutput ? part.output : undefined;

  // size guard 用 estimateTokens（项目标准 token 度量，自动处理 image/file 固定开销）；
  // raw 值缺失贡献 0，避免下方 `?? {}` 标准化后被空对象 "{}" 虚增。
  const rawInputTokens = rawInput === undefined ? 0 : estimateTokens(rawInput as Record<string, unknown>);
  const rawOutputTokens = rawOutput === undefined ? 0 : estimateTokens(rawOutput as Record<string, unknown>);
  const rawTokens = rawInputTokens + rawOutputTokens;
  if (rawTokens < budget * 1.2) return null;

  // 标准化只为满足 ToolCompactFn 的 Record<string, unknown> 签名（在 @zapvol/common 写死）
  const input = (rawInput ?? {}) as Record<string, unknown>;
  const output = (rawOutput ?? {}) as Record<string, unknown>;

  return { compactor, input, output, hint: { budget, level }, rawTokens };
}
