/**
 * 压缩前置规划 —— step-time compact 与 turn summary precompact 共享的前置 phase。
 *
 * 集中"调 compactor 之前的确定性检查 + 入参标准化":
 *   1. 工具是否有注册 compactor(无则 `logger.warn` + 返回 null,不做默认 fallback)
 *   2. raw input / output 提取(state-aware:非 output-available 时 output 为 {})
 *   3. size guard:rawTokens ≥ budget × 1.2 才有压缩余地
 *
 * 任一检查不过返回 null,调用方原样保留 part;通过则返回 ToolCompactionPlan,调用方据此叠加各自的
 * 副作用层(cache / offload / 结果套用)—— 这些故意留给 caller,因为 step-time / turn-summarize
 * 在副作用层的设计意图不同。
 */

import { getToolName } from "ai";

import type { ToolCompactFn } from "../../../tools";
import type { CompactHint } from "../../../tools/types";
import type { CompactionDeps } from "../../types";
import { estimateTokens } from "../../utils/messages";
import type { ToolPart } from "./build-part";

export interface ToolCompactionPlan {
  /** 工具的 compact 钩子(已确认非空) */
  compactor: ToolCompactFn;
  /** 标准化后的 input(原 nullish 已 ?? {}) */
  input: Record<string, unknown>;
  /** 标准化后的 output(state !== "output-available" 时为 {}) */
  output: Record<string, unknown>;
  /** 压缩 hint({ budget, level };budget 是 tokens) */
  hint: CompactHint;
  /** 压缩前的 raw input + output token 估算(estimateTokens,含 image/file 固定开销) */
  rawTokens: number;
}

/**
 * @param part         待压缩的 tool UIPart
 * @param compactors   工具注册表的 compact 钩子映射(一般来自 `toolRegistry.getCompactors()`)
 * @param budget       hint.budget(tokens 单位);同时用作 size guard 阈值(rawTokens ≥ budget × 1.2)
 * @param level        hint.level("truncate" 走 step-time 窄预算 / "summary" 走 turn-summarize 宽预算)
 * @param logger       未注册 compactor 时的 warn 日志输出
 */
export function planToolCompaction(
  part: ToolPart,
  compactors: Record<string, ToolCompactFn>,
  budget: number,
  level: CompactHint["level"],
  logger: CompactionDeps["logger"],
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

  // size guard 用 estimateTokens(项目标准 token 度量,自动处理 image/file 固定开销);
  // raw 值缺失贡献 0,避免下方 `?? {}` 标准化后被空对象 "{}" 虚增。
  const rawInputTokens = rawInput === undefined ? 0 : estimateTokens(rawInput as Record<string, unknown>);
  const rawOutputTokens = rawOutput === undefined ? 0 : estimateTokens(rawOutput as Record<string, unknown>);
  const rawTokens = rawInputTokens + rawOutputTokens;
  if (rawTokens < budget * 1.2) return null;

  // 标准化只为满足 ToolCompactFn 的 Record<string, unknown> 签名(在 @zapvol/common 写死)
  const input = (rawInput ?? {}) as Record<string, unknown>;
  const output = (rawOutput ?? {}) as Record<string, unknown>;

  return { compactor, input, output, hint: { budget, level }, rawTokens };
}
