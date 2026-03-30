/**
 * 工具数据梯度截断（Tool Truncation）
 *
 * 保留最近 N 个 tool parts 完整，从最旧开始逐个截断。
 * 每截断一个后检查是否低于预算，够了就停。
 * 跳过已处理的 toolCallId，累计节省量到 TruncationState。
 */

import { getToolName, isToolUIPart, type DynamicToolUIPart, type ToolUIPart, type UIMessage } from "ai";

import type { CompactHint } from "@zapvol/common";

import { getToolCompactors, type ToolCompactor } from "../tools";
import { TOOL_KEEP_RECENT, TOOL_TRUNCATE_CHARS } from "./config";
import { offloadToolData, readCompactCache, writeCompactCache, type CachedCompactResult } from "./offload";
import type { CompactionDeps, TruncationState } from "./types";
import { stringifyValue } from "./utils";

type ToolPart = ToolUIPart | DynamicToolUIPart;

// ============================================================================
// 公开 API
// ============================================================================

/**
 * 梯度截断：保留最近 N 个 tool parts 完整，从最旧开始逐个截断。
 *
 * @param messages     可压缩区域的 UIMessage
 * @param deps         压缩依赖
 * @param state        截断状态（跨步骤持久化：已处理的 toolCallId + 累计节省量）
 * @param currentTokens 当前 inputTokens
 * @param budget       预算（contextWindow × 0.8）
 * @returns result — 截断后的 UIMessage，tokensAfter — 截断后的 token 数
 */
export async function truncateTools(
  messages: UIMessage[],
  deps: CompactionDeps,
  state: TruncationState,
  currentTokens: number,
  budget: number,
): Promise<{ result: UIMessage[]; tokensAfter: number }> {
  // 收集未处理的 tool parts（从旧到新）
  const refs: ToolPartRef[] = [];
  for (let msgIdx = 0; msgIdx < messages.length; msgIdx++) {
    const msg = messages[msgIdx];
    if (msg.role !== "assistant") continue;
    for (let partIdx = 0; partIdx < msg.parts.length; partIdx++) {
      const part = msg.parts[partIdx];
      if (!isToolUIPart(part)) continue;
      if (state.tools.has(part.toolCallId)) continue;
      refs.push({ msgIdx, partIdx });
    }
  }

  if (refs.length === 0) return { result: messages, tokensAfter: currentTokens };

  // 保留最近 N 个不截断，其余为候选
  const candidates = refs.slice(0, Math.max(0, refs.length - TOOL_KEEP_RECENT));
  if (candidates.length === 0) return { result: messages, tokensAfter: currentTokens };

  // 从最旧开始逐个截断，够了就停
  const compactors = getToolCompactors();
  const replacements = new Map<string, ToolPart>();
  let tokens = currentTokens;

  for (const ref of candidates) {
    if (tokens <= budget) break;

    const part = messages[ref.msgIdx].parts[ref.partIdx] as ToolPart;

    const { part: compacted, tokenReduction } = await compactToolPart(part, compactors, deps);
    if (compacted === part) continue;

    replacements.set(`${ref.msgIdx}:${ref.partIdx}`, compacted);
    state.tools.add(part.toolCallId);
    state.totalReduction += tokenReduction;
    tokens -= tokenReduction;
  }

  if (replacements.size === 0) return { result: messages, tokensAfter: tokens };

  // 应用替换
  const result: UIMessage[] = [];
  for (let msgIdx = 0; msgIdx < messages.length; msgIdx++) {
    const msg = messages[msgIdx];
    if (msg.role !== "assistant") {
      result.push(msg);
      continue;
    }

    let changed = false;
    const newParts = msg.parts.map((part, partIdx) => {
      const replacement = replacements.get(`${msgIdx}:${partIdx}`);
      if (replacement) {
        changed = true;
        return replacement;
      }
      return part;
    });

    result.push(changed ? ({ ...msg, parts: newParts } as UIMessage) : msg);
  }

  return { result, tokensAfter: tokens };
}

// ============================================================================
// 内部函数
// ============================================================================

/** tool part 在 UIMessage 列表中的位置 */
interface ToolPartRef {
  msgIdx: number;
  partIdx: number;
}

/** 估算 tool part 的 input + output 字符总量 */
function measurePartSize(part: ToolPart): number {
  const inputSize = "input" in part ? stringifyValue(part.input).length : 0;
  const outputSize = "output" in part ? stringifyValue(part.output).length : 0;
  return inputSize + outputSize;
}

/**
 * 压缩单个 tool part。
 *
 * 仅当工具在 ServerToolConfig 中定义了 compact 钩子时才会压缩，
 * 否则保持原样返回——JSON 结构化数据按字符截取没有意义，如何压缩完全由工具自身决定。
 *
 * @param part       — 待压缩的工具调用 part（包含 toolCallId、input、output 等）
 * @param compactors — toolName → compact 函数的映射表，来自 getToolCompactors()
 * @param deps       — 压缩依赖（storage 用于落盘、taskId 用于生成存储路径）
 * @returns 压缩后的 part，若无需压缩则返回原 part 引用
 *
 * 注意：input 参数结构（key）由工具 schema 定义不可修改，但参数值可以精简。
 * compact 钩子返回 `{ input?, output? }`，分别替换超阈值的 input/output。
 *
 * @example read_file — 输出大（文件内容），输入小（路径）
 * // compact 钩子：output 压缩为摘要，input 未超阈值不处理
 * //   compact(toolName, input, output, hint) {
 * //     return { output: { compacted: true, path: input.path, lines: 120 } };
 * //   }
 * //
 * // 压缩前:
 * //   { input: { path: "/src/app.ts" }, output: "...5000字符的文件内容..." }
 * // 压缩后:
 * //   { input: { path: "/src/app.ts" },                                       ← input 未超阈值，不变
 * //     output: { compacted: true, path: "/src/app.ts", lines: 120,
 * //              _compacted: "Content has been compacted. Full data saved to: /offload/tc_1.json. Use read_file to retrieve if needed." } }
 *
 * @example write_file — 输入大（写入内容），输出小（状态）
 * // compact 钩子：精简 content 值为摘要，保持参数结构不变
 * //   compact(toolName, input, output, hint) {
 * //     return { input: { path: input.path, content: `[${input.content.length} chars written]` } };
 * //   }
 * //
 * // 压缩前:
 * //   { input: { path: "/src/app.ts", content: "...5000字符..." }, output: { success: true } }
 * // 压缩后:
 * //   { input: { path: "/src/app.ts", content: "[5000 chars written]" },  ← content 值被精简
 * //     output: { success: true } }                                       ← output 未超阈值，不变
 *
 * // 若工具没有定义 compact → 原样返回，不做任何处理
 */
async function compactToolPart(
  part: ToolPart,
  compactors: Record<string, ToolCompactor>,
  deps: CompactionDeps,
): Promise<{ part: ToolPart; tokenReduction: number }> {
  const toolName = getToolName(part);

  // 没有定义 compact 的工具不压缩
  const compactor: ToolCompactor | undefined = compactors[toolName];
  if (!compactor) return { part, tokenReduction: 0 };

  const hasOutput = part.state === "output-available";
  const rawInput = "input" in part ? part.input : undefined;
  const rawOutput = hasOutput ? part.output : undefined;

  // 1. 查缓存：同一 toolCallId 只压缩一次
  const cached = await readCompactCache(deps.storage, deps.taskId, part.toolCallId);
  if (cached) {
    return applyCompactResult(part, cached, hasOutput, rawInput, rawOutput);
  }

  // 2. 落盘完整数据，供后续检索恢复
  const filePath = await offloadToolData(
    deps.storage,
    deps.taskId,
    part.toolCallId,
    JSON.stringify({ input: rawInput, output: rawOutput }, null, 2),
  );
  if (!filePath) return { part, tokenReduction: 0 };

  // 3. 调用工具自定义的 compact 钩子
  const hint: CompactHint = { budget: TOOL_TRUNCATE_CHARS, level: "truncate" };
  const compactResult = compactor(
    (rawInput ?? {}) as Record<string, unknown>,
    (rawOutput ?? {}) as Record<string, unknown>,
    hint,
  );

  // compactor 返回 undefined 表示该工具此次不需要压缩
  if (!compactResult) return { part, tokenReduction: 0 };

  // 4. 写入缓存（附带落盘路径，后续从缓存恢复时也能拿到）
  const resultWithPath = { ...compactResult, _offloadPath: filePath };
  void writeCompactCache(deps.storage, deps.taskId, part.toolCallId, resultWithPath);

  return applyCompactResult(part, resultWithPath, hasOutput, rawInput, rawOutput);
}

/** 将 CompactResult 应用到 tool part 上 */
function applyCompactResult(
  part: ToolPart,
  compactResult: CachedCompactResult,
  hasOutput: boolean,
  rawInput: unknown,
  rawOutput: unknown,
): { part: ToolPart; tokenReduction: number } {
  const offloadPath = compactResult._offloadPath;
  const compactedInput = compactResult.input ?? rawInput;
  const compactedOutput = compactResult.output
    ? {
        ...compactResult.output,
        ...(offloadPath && {
          _compacted: `Content has been compacted. Full data saved to: ${offloadPath}. Use read_file to retrieve if needed.`,
        }),
      }
    : rawOutput;

  const compactedPart = hasOutput
    ? ({ ...part, input: compactedInput, output: compactedOutput } as ToolPart)
    : ({ ...part, input: compactedInput } as ToolPart);

  // 优先使用工具提供的节省量，否则按压缩前后字符差 / 4 估算
  const beforeSize =
    (rawInput !== undefined ? stringifyValue(rawInput).length : 0) +
    (rawOutput !== undefined ? stringifyValue(rawOutput).length : 0);
  const afterSize = measurePartSize(compactedPart);
  const tokenReduction = compactResult.tokenReduction ?? Math.max(0, Math.floor((beforeSize - afterSize) / 4));

  return { part: compactedPart, tokenReduction };
}
